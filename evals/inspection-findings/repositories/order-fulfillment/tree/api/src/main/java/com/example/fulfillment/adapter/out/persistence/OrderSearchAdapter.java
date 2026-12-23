package com.example.fulfillment.adapter.out.persistence;

import com.example.fulfillment.domain.Order;
import jakarta.persistence.EntityManager;
import java.util.List;
import org.springframework.stereotype.Component;

/** Finds the orders that a member of staff asks for by name. */
@Component
public class OrderSearchAdapter {

    private static final int SEARCH_LIMIT = 50;

    private final EntityManager entityManager;

    public OrderSearchAdapter(EntityManager entityManager) {
        this.entityManager = entityManager;
    }

    /** Finds the newest orders of a recipient. */
    public List<Order> findByRecipient(String recipient) {
        String queryText = "select o from Order o where o.recipient = '" + recipient + "' order by o.id desc";
        return entityManager
                .createQuery(queryText, Order.class)
                .setMaxResults(SEARCH_LIMIT)
                .getResultList();
    }

    /** Finds the order with a reference. */
    public List<Order> findByReference(String reference) {
        return entityManager
                .createQuery("select o from Order o where o.reference = :reference", Order.class)
                .setParameter("reference", reference)
                .setMaxResults(1)
                .getResultList();
    }
}
