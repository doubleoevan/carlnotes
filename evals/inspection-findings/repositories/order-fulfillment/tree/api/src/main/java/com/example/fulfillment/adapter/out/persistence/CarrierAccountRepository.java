package com.example.fulfillment.adapter.out.persistence;

import com.example.fulfillment.domain.CarrierAccount;
import org.springframework.data.jpa.repository.JpaRepository;

/** The merchants' carrier accounts. */
public interface CarrierAccountRepository extends JpaRepository<CarrierAccount, Long> {}
