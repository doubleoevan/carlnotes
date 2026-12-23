package com.example.fulfillment.adapter.out.persistence;

import static org.assertj.core.api.Assertions.assertThat;

import com.example.fulfillment.domain.OrderStatus;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.orm.jpa.DataJpaTest;
import org.springframework.data.domain.Limit;

@DataJpaTest
class OrderRepositoryTest {

    @Autowired
    private OrderRepository orderRepository;

    @Test
    void aPageHoldsNoMoreThanItsLimit() {
        assertThat(orderRepository.findByStatusAndIdGreaterThanOrderById(OrderStatus.SHIPPED, 0L, Limit.of(2)))
                .hasSizeLessThanOrEqualTo(2);
    }
}
