package com.example.fulfillment.adapter.out.persistence;

import com.example.fulfillment.domain.Order;
import com.example.fulfillment.domain.OrderStatus;
import java.util.Collection;
import java.util.List;
import org.springframework.data.domain.Limit;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.transaction.annotation.Transactional;

/** The queries on orders that both apps share. */
public interface OrderRepository extends JpaRepository<Order, Long> {

    List<Order> findTop200ByWarehouseIdOrderByPlacedAtDesc(Long warehouseId);

    List<Order> findByStatus(OrderStatus status);

    List<Order> findByStatusAndIdGreaterThanOrderById(OrderStatus status, Long afterOrderId, Limit limit);

    @Query("select distinct o from Order o join fetch o.lines where o.id in :orderIds order by o.id")
    List<Order> findWithLines(@Param("orderIds") Collection<Long> orderIds);

    @Transactional
    @Modifying
    @Query("update Order o set o.status = :status where o.id in :orderIds")
    int updateStatus(@Param("orderIds") Collection<Long> orderIds, @Param("status") OrderStatus status);
}
