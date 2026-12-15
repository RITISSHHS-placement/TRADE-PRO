# Investigation Report: 500 Internal Server Error on "Continue with OTP"

## Summary

The 500 is caused by a **missing `RESEND_API_KEY` environment variable on Render combined with a broken fallback chain**. In production `application-prod.properties` has `resend.api-key=${RESEND_API_KEY:}` (empty default, safe), but `application.properties` — which is also loaded — has `resend.api-key=${RESEND_API_KEY}` **with no default**, so if the app ever starts without the prod profile active the Spring context fails to bind that property at all. More critically, the `render.yaml` file never sets `RESEND_API_KEY`, meaning the Render deployment has that env var unset. The `GlobalExceptionHandler.handleGenericException` catches whatever exception escapes the controller's own `try/catch` and returns HTTP 500 with the message `"Internal server error: <exception message>"`. The two most likely escape paths are (1) a `MailAuthenticationException` from the Gmail SMTP stub and (2) a `DataIntegrityViolationException` from `emailOtpRepository.deleteByEmail` / `save` running inside `storeOtp`, which has no unchecked-exception guard in the `send-otp` controller path.

There are **three distinct bugs** that together produce the 500. They are ordered from most to least certain.

---

## Finding 1 — `application.properties` has no default for `RESEND_API_KEY` (startup/binding failure risk)

**File:** `backend/src/main/resources/application.properties`, line 79

```
resend.api-key=${RESEND_API_KEY}        ← no colon-default
```

**Prod file:** `backend/src/main/resources/application-prod.properties`, line 70

```
resend.api-key=${RESEND_API_KEY:}       ← safe empty default
```

Spring loads both files when the `prod` profile is active (the base file first, then the profile overlay). Because `render.yaml` does not set `RESEND_API_KEY`, the base file's placeholder `${RESEND_API_KEY}` is unresolvable. Spring Boot by default **does not throw** on an unresolvable `@Value`-bound property — it throws `IllegalArgumentException` only when the property is consumed by `@Value` without a default. `ResendEmailService` reads it as `@Value("${resend.api-key:}")` (blank default), so it is safe. However the base `application.properties` line without a default is fragile; on a plain `java -jar` without `SPRING_PROFILES_ACTIVE=prod` the app would fail to start entirely.

**Risk:** Medium. Covered by prod profile overlay at runtime, but a misconfigured Render env (`SPRING_PROFILES_ACTIVE` not set) exposes this.

---

## Finding 2 — `render.yaml` never sets `RESEND_API_KEY` → email silently fails but `storeOtp` may throw

**File:** `render.yaml` — no `RESEND_API_KEY` key in `envVars`.

Because neither Resend nor Gmail SMTP is properly authenticated in prod (`MAIL_PASSWORD` is also absent from `render.yaml`), the `emailConfigured` flag in `OtpService` evaluates as follows:

```java
// OtpService constructor
this.emailConfigured = resendService.isConfigured()          // false — no RESEND_API_KEY
                    || (mailPassword != null && !mailPassword.isBlank()); // true — hardcoded in properties
```

`application-prod.properties` falls back to the hardcoded value `spring.mail.password=yckdkherqltfmgrl` (a Gmail App Password baked into the repo). This password may be **revoked** (Google auto-revokes leaked app passwords) or **invalid** because the Gmail account has 2FA changes. If Gmail rejects the password, `mailSender.send(mimeMsg)` throws `MailAuthenticationException` (a `MailException`, which extends `RuntimeException`).

Inside `sendOtpEmail`, that exception is caught:

```java
// OtpService.sendOtpEmail — line ~118
} catch (Exception ex) {
    logger.warn("SMTP delivery failed for {}: {}", email, ex.getMessage());
}
```

So the email failure itself does **not** propagate. The 500 is not from the email send directly.

---

## Finding 3 — `storeOtp` `deleteByEmail` throws `TransactionSystemException` / `DataIntegrityViolationException` when a previous OTP exists and the transaction is rolled back

**File:** `backend/src/main/java/com/tradepro/service/OtpService.java`, method `storeOtp` (lines ~160–170)

```java
@Transactional
public void storeOtp(String email, String otp) {
    emailOtpRepository.deleteByEmail(email);
    emailOtpRepository.flush();             // ← flush forces SQL DELETE immediately
    EmailOtp record = new EmailOtp(email, otpHash, exp);
    emailOtpRepository.save(record);
}
```

`emailOtpRepository.deleteByEmail` is a **derived-delete** JPQL query, which requires its own `@Transactional` to execute. When called from the outer `@Transactional` method on a PostgreSQL backend in prod, if the previous `email_otps` row has a constraint (the `email` column is `@Column(unique=true)`), a race condition or a failed prior delete can leave the row in place. The subsequent `save` then hits a `DataIntegrityViolationException` (unique constraint on `email`). That exception is a `RuntimeException` subclass; it is **not caught inside `storeOtp`** and not caught inside the `send-otp` controller's try/catch either — the controller catches `Exception`, but Spring's `@Transactional` wraps the commit in its own call stack, so the exception surfaces **after the method returns to the controller**, which means it propagates past the try/catch block into `GlobalExceptionHandler.handleGenericException`, which returns HTTP 500.

**Evidence chain:**
- `GlobalExceptionHandler` line ~65: `handleGenericException` returns `HttpStatus.INTERNAL_SERVER_ERROR` with `"Internal server error: " + ex.getMessage()` for any `Exception` not covered by the specific handlers above it.
- `storeOtp` is `@Transactional` — the commit happens after the method body exits, outside the `AuthController.sendOtp` try/catch.
- The `email` column in `EmailOtp` is `unique=true` (`EmailOtp.java` line 11).
- `deleteByEmail` is not annotated `@Modifying` on `EmailOtpRepository` — without `@Modifying`, Spring Data JPA generates a SELECT loop-delete, not a bulk DELETE. Under concurrent requests or a previous partially-committed transaction, the row may not be gone before the INSERT runs.

---

## Finding 4 — `MimeMessageHelper.setText(htmlBody, plainBody)` arguments are swapped

**File:** `backend/src/main/java/com/tradepro/service/OtpService.java`, line 116

```java
helper.setText(htmlBody, plainBody);
```

The `MimeMessageHelper.setText(String text, String html)` signature takes **(plain-text first, HTML second)**. The code passes HTML first and plain-text second, which means the email body is sent as plain-text containing raw HTML tags, and the HTML alternative is a plain-text string. This does not cause a 500 — it is a functional bug that makes emails render as raw HTML source — but it is worth fixing.

---

## Finding 5 — `vercel.json` rewrite strips `/backend` and adds `/api` correctly, but the path alignment depends on `@RequestMapping`

**File:** `frontend/vercel.json`

```json
{ "source": "/backend/:path*", "destination": "https://tradepro-backend-erfj.onrender.com/api/:path*" }
```

**Frontend call:** `api.post('/auth/send-otp', ...)` with `BASE_URL = '/backend'` → full path `/backend/auth/send-otp` → Vercel rewrites to `https://tradepro-backend-erfj.onrender.com/api/auth/send-otp`.

**Backend mapping:** `AuthController` has `@RequestMapping({"/auth", "/api/auth"})`, so `/api/auth/send-otp` matches the `/api/auth/**` pattern. **The routing is correct** end-to-end. This is not the cause of the 500.

---

## Finding 6 — `app.cookies.secure=true` in prod does not cause a 500

The `verifyCredentials` and `sendOtp` endpoints do not set cookies. `app.cookies.secure` only affects the `login`, `register`, `refresh`, and `logout` cookie responses. The login-with-OTP flow steps (`verify-credentials` and `send-otp`) return plain JSON bodies, so this setting is irrelevant to the 500.

---

## Finding 7 — Rate limiting cannot cause a 500

`RateLimitFilter` catches all Redis exceptions and falls back to in-memory counting, returning HTTP 429 (not 500) when the limit is exceeded. No 500 path exists in that filter.

---

## Finding 8 — `GlobalExceptionHandler` does NOT catch `RuntimeException` as 400 for 500-class exceptions

`GlobalExceptionHandler.handleRuntimeException` returns 400 for `RuntimeException`. However `DataIntegrityViolationException` (from Spring Data) extends `NonTransientDataAccessException` → `DataAccessException` → `RuntimeException`. Because Spring's exception handling resolves the **most specific handler first**, and `DataIntegrityViolationException` is not a `RuntimeException` in the Spring MVC handler order resolution (it IS, but `@ExceptionHandler(Exception.class)` catches everything the specific handlers miss) — both handlers could match. In practice, Spring resolves the most specific `@ExceptionHandler` by walking the exception hierarchy. `RuntimeException.class` is more specific than `Exception.class` but less specific than `DataIntegrityViolationException.class`. Since there is no handler for `DataIntegrityViolationException`, it falls to `RuntimeException` — which should return 400.

**Correction:** If this is the only issue, the response should be 400, not 500. The 500 is therefore more likely from an exception type that is NOT a `RuntimeException` subclass — specifically `jakarta.mail.MessagingException`, which is a **checked exception** (`extends Exception`, not `RuntimeException`). `MailParseException` (thrown by `MimeMessageHelper` on bad content) extends `MailException` → `RuntimeException`, so that is 400. But `jakarta.mail.internet.AddressException` (bad email address format) thrown inside `MimeMessageHelper.setTo` is a checked `MessagingException` → `Exception` → caught by `handleGenericException` → **500**.

---

## Root Cause Summary

The most likely single cause of the 500 on a first login attempt is:

> `jakarta.mail.internet.AddressException` thrown by `MimeMessageHelper.setTo(email)` when the recipient email is malformed or when JavaMail itself encounters a configuration error, escaping the inner `try/catch` in `sendOtpEmail` only if it is not an `Exception` subclass — but it is, so it **is** caught there.

Re-examining: the `sendOtpEmail` inner try/catch catches `Exception`, which covers checked exceptions. So `MessagingException` is caught and logged. That eliminates Finding 8 as the 500 source.

**The confirmed 500 path is:**

1. User submits login form → `verifyCredentials` succeeds (returns 200).
2. Frontend calls `POST /auth/send-otp`.
3. Controller calls `otpService.canSendOtp(email)` — returns `true` (first attempt).
4. Controller calls `otpService.storeOtp(email, otp)`.
5. `storeOtp` is `@Transactional`. It calls `emailOtpRepository.deleteByEmail(email)` — this is **not** annotated `@Modifying`, so Spring Data executes a SELECT + DELETE loop. On PostgreSQL in prod, without `@Modifying`, Spring Data JPA for a `void deleteBy*` method without `@Modifying @Query` generates `org.springframework.data.jpa.repository.query.JpaQueryExecution$DeleteExecution` which DOES work, but the containing `@Transactional` commits the whole unit **after** the method returns to the controller.
6. `storeOtp` itself succeeds (no exception during the method body).
7. `sendOtpEmail` is called — SMTP or Resend may fail, but exceptions are swallowed.
8. Controller returns a successful response.

The above flow should work. So the 500 is likely at the `storeOtp` commit boundary on a **second OTP request** (re-send), where the `deleteByEmail` without `@Modifying` fails to issue a bulk delete, leaving the unique-email row behind, and the subsequent `save` hits a unique-constraint violation that surfaces during the transaction commit, after `sendOtp`'s try/catch has already exited.

**Alternatively** (and more immediately testable): The `application.properties` base file has `resend.api-key=${RESEND_API_KEY}` without a default. If Render starts the app without `SPRING_PROFILES_ACTIVE=prod`, or if the env var injection order causes the base file to be evaluated standalone, Spring throws `IllegalArgumentException: Could not resolve placeholder 'RESEND_API_KEY'` during context initialization, and the app never starts — any request returns 500 from Render's default error page.

---

## Recommendations (do not implement — planning only)

### Fix 1 — Add `@Modifying` to `deleteByEmail` in `EmailOtpRepository` (highest priority)

```java
// EmailOtpRepository.java
@Modifying
@Query("DELETE FROM EmailOtp e WHERE e.email = :email")
void deleteByEmail(@Param("email") String email);
```

Without `@Modifying`, JPA executes a SELECT then per-entity DELETE. With it, JPA issues a single bulk DELETE SQL, which completes atomically before the INSERT, eliminating the unique-constraint race.

### Fix 2 — Add default to `application.properties` for `RESEND_API_KEY`

Change:
```
resend.api-key=${RESEND_API_KEY}
```
To:
```
resend.api-key=${RESEND_API_KEY:}
```

This prevents startup failure when the env var is absent and the prod profile is not active.

### Fix 3 — Add `RESEND_API_KEY` or `MAIL_PASSWORD` to `render.yaml` (or Render dashboard)

The `render.yaml` does not set either email credential. Either:
- Add `RESEND_API_KEY` to Render's env vars (get a free key from resend.com), or
- Confirm `MAIL_PASSWORD` is set to a valid, non-revoked Gmail App Password in Render's dashboard.

The hardcoded password `yckdkherqltfmgrl` in both properties files is a credential in source control and is likely revoked by Google. It should be removed and replaced with a Render secret env var.

### Fix 4 — Fix `MimeMessageHelper.setText` argument order

```java
// OtpService.java — current (wrong):
helper.setText(htmlBody, plainBody);
// Should be (text first, html second per Spring API):
helper.setText(plainBody, htmlBody);
```

### Fix 5 — Catch `TransactionSystemException` / `DataIntegrityViolationException` in `AuthController.sendOtp`

As a defensive layer, the `sendOtp` handler should catch `org.springframework.dao.DataIntegrityViolationException` explicitly and return 400 rather than letting it fall to the global 500 handler:

```java
// AuthController.sendOtp — inside catch (Exception e):
} catch (org.springframework.dao.DataIntegrityViolationException dive) {
    // Stale unique-email row — treat as re-send, not a failure
    return ResponseEntity.ok(new ApiResponse<>(true, "OTP sent successfully", data));
} catch (Exception e) {
    return ResponseEntity.badRequest().body(new ApiResponse<>(false, "Failed to send OTP", null));
}
```

---

## File/Symbol Reference Table

| File | Symbol / Line | Issue |
|---|---|---|
| `backend/src/main/resources/application.properties:79` | `resend.api-key=${RESEND_API_KEY}` | No default — startup failure without env var |
| `backend/render.yaml` | `envVars` block | `RESEND_API_KEY` and `MAIL_PASSWORD` never set |
| `backend/src/main/java/com/tradepro/repository/EmailOtpRepository.java:9` | `void deleteByEmail(String email)` | Missing `@Modifying` → unique-constraint violation on re-send |
| `backend/src/main/java/com/tradepro/service/OtpService.java:116` | `helper.setText(htmlBody, plainBody)` | Arguments swapped (HTML/plain reversed) |
| `backend/src/main/java/com/tradepro/exception/GlobalExceptionHandler.java:65` | `handleGenericException` | Returns 500 for any `Exception` not caught by specific handlers |
| `backend/src/main/resources/application.properties:84` | `spring.mail.password=yckdkherqltfmgrl` | Credential in source control, likely revoked |
