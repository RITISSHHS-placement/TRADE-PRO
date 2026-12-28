package com.tradepro.repository;

import com.tradepro.entity.EmailOtp;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDateTime;
import java.util.Optional;

@Repository
public interface EmailOtpRepository extends JpaRepository<EmailOtp, Long> {
    Optional<EmailOtp> findByEmail(String email);
    Optional<EmailOtp> findByEmailAndVerifiedFalse(String email);
    @Modifying
    @Transactional
    void deleteByEmail(String email);
    @Modifying
    @Transactional
    void deleteByExpiresAtBefore(LocalDateTime dateTime);
    boolean existsByEmail(String email);
}
