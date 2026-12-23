package com.example.fulfillment.adapter.out.persistence;

import com.example.fulfillment.domain.Order;
import java.util.Collection;
import java.util.List;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

/** The orders that a packing wave reads. */
public interface PackingOrderRepository extends JpaRepository<Order, Long> {

    @Query("select o from Order o where o.id in :orderIds")
    List<Order> findForPacking(@Param("orderIds") Collection<Long> orderIds);
}
