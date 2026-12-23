//! Holds the entity and repository files that the typing and database tests read.

/// Names the Java entity's file.
pub const ORDER_PATH: &str = "src/main/java/com/acme/orders/Order.java";

/// Holds a Java entity with a lazy collection, a lazy single relation and a Lombok getter for each field.
pub const ORDER_TEXT: &str = r#"package com.acme.orders;

import jakarta.persistence.Entity;
import jakarta.persistence.FetchType;
import jakarta.persistence.ManyToOne;
import jakarta.persistence.OneToMany;
import java.util.List;
import lombok.Getter;

@Entity
@Getter
public class Order {
    private Long id;

    @OneToMany(mappedBy = "order")
    private List<Item> items;

    @ManyToOne(fetch = FetchType.LAZY)
    private Customer customer;

    private boolean open;
}
"#;

/// Names the file of the entity that an order points to.
pub const CUSTOMER_PATH: &str = "src/main/java/com/acme/orders/Customer.java";

/// Holds an entity with a getter for its id and its name.
pub const CUSTOMER_TEXT: &str = r"package com.acme.orders;

import jakarta.persistence.Entity;

@Entity
public class Customer {
    private Long id;
    private String name;

    public Long getId() { return id; }
    public String getName() { return name; }
}
";

/// Names the repository's file.
pub const REPOSITORY_PATH: &str = "src/main/java/com/acme/orders/OrderRepository.java";

/// Holds a repository with derived queries, a paged query and queries that fetch the relation with the rows.
pub const REPOSITORY_TEXT: &str = r#"package com.acme.orders;

import java.util.List;
import java.util.Optional;
import org.springframework.data.domain.Limit;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.EntityGraph;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;

public interface OrderRepository extends JpaRepository<Order, Long> {
    List<Order> findByStatus(String status);

    List<Order> findTop10ByStatus(String status);

    Order findFirstByStatus(String status);

    Optional<Order> findByNumber(String number);

    Page<Order> findByStatus(String status, Pageable pageable);

    List<Order> findByNumberStartingWith(String prefix, Limit limit);

    @EntityGraph(attributePaths = "items")
    List<Order> findByCustomerId(Long customerId);

    @Query("select o from Order o join fetch o.items where o.open = true")
    List<Order> findOpenWithItems();
}
"#;

/// Lists the entity, the entity it points to and the repository.
pub const ENTITY_FILES: [(&str, &str); 3] = [
    (ORDER_PATH, ORDER_TEXT),
    (CUSTOMER_PATH, CUSTOMER_TEXT),
    (REPOSITORY_PATH, REPOSITORY_TEXT),
];

/// Returns the entity files with one more file.
pub fn with_entities<'files>(path: &'files str, source_text: &'files str) -> Vec<(&'files str, &'files str)> {
    let mut source_files = ENTITY_FILES.to_vec();
    source_files.push((path, source_text));
    source_files
}
