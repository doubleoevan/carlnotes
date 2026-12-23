package com.example.fulfillment.worker

import java.time.Duration
import org.springframework.boot.autoconfigure.SpringBootApplication
import org.springframework.boot.autoconfigure.domain.EntityScan
import org.springframework.boot.runApplication
import org.springframework.boot.web.client.RestTemplateBuilder
import org.springframework.context.annotation.Bean
import org.springframework.data.jpa.repository.config.EnableJpaRepositories
import org.springframework.scheduling.annotation.EnableScheduling
import org.springframework.web.client.RestTemplate

/** Starts the worker with the entities and the repositories of the API. */
@EnableScheduling
@EntityScan("com.example.fulfillment")
@EnableJpaRepositories("com.example.fulfillment")
@SpringBootApplication
class WorkerApplication {

    /** Calls the services of the internal network. */
    @Bean
    fun restTemplate(builder: RestTemplateBuilder): RestTemplate = builder.readTimeout(Duration.ofSeconds(5)).build()
}

fun main(args: Array<String>) {
    runApplication<WorkerApplication>(*args)
}
