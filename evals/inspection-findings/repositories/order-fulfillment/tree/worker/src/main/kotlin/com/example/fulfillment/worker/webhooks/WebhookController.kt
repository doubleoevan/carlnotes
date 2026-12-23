package com.example.fulfillment.worker.webhooks

import java.time.Duration
import kotlinx.coroutines.reactor.awaitSingle
import org.springframework.web.bind.annotation.GetMapping
import org.springframework.web.bind.annotation.PostMapping
import org.springframework.web.bind.annotation.RequestBody
import org.springframework.web.bind.annotation.RestController
import org.springframework.web.reactive.function.client.WebClient

/** The webhook test of a merchant and the status of the carriers. */
@RestController
class WebhookController {

    private val webClient = WebClient.create()

    /** The address that a merchant wants its events at. */
    data class WebhookTest(val callbackUrl: String)

    /** Sends one test event to a merchant's address. */
    @PostMapping("/webhooks/test")
    suspend fun sendTestEvent(@RequestBody webhookTest: WebhookTest): Int =
        webClient.post()
            .uri(webhookTest.callbackUrl)
            .bodyValue("test")
            .retrieve()
            .toBodilessEntity()
            .timeout(Duration.ofSeconds(5))
            .awaitSingle()
            .statusCode
            .value()

    /** Reads the status page that the carriers share. */
    @GetMapping("/carriers/status")
    suspend fun getCarrierStatus(): String =
        webClient.get()
            .uri("https://status.carriers.example.com/summary")
            .retrieve()
            .bodyToMono(String::class.java)
            .timeout(Duration.ofSeconds(5))
            .awaitSingle()
}
