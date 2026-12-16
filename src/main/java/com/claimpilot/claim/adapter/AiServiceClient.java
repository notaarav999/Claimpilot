package com.claimpilot.claim.adapter;

import com.claimpilot.shared.error.ApiException;
import com.fasterxml.jackson.databind.JsonNode;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.MediaType;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;

import java.net.http.HttpClient;
import java.time.Duration;

/** Calls the Python advisory service with a shared key and a short timeout; any failure becomes a clean 503. */
@Component
class AiServiceClient {

    private final String baseUrl;
    private final String apiKey;
    private final RestClient http;

    AiServiceClient(@Value("${claimpilot.ai.base-url:}") String baseUrl,
                    @Value("${claimpilot.ai.api-key:}") String apiKey,
                    @Value("${claimpilot.ai.timeout:PT3S}") Duration timeout) {
        this.baseUrl = baseUrl == null ? "" : baseUrl.strip();
        this.apiKey = apiKey;
        HttpClient client = HttpClient.newBuilder().connectTimeout(timeout).build();
        JdkClientHttpRequestFactory factory = new JdkClientHttpRequestFactory(client);
        factory.setReadTimeout(timeout);
        this.http = RestClient.builder().requestFactory(factory).build();
    }

    boolean enabled() {
        return !baseUrl.isEmpty() && apiKey != null && !apiKey.isBlank();
    }

    JsonNode post(String path, Object body) {
        try {
            return http.post().uri(baseUrl + path).contentType(MediaType.APPLICATION_JSON)
                    .header("X-API-Key", apiKey).body(body).retrieve().body(JsonNode.class);
        } catch (RestClientException e) {
            throw new ApiException(503, "advisory-unavailable", "the advisory AI service did not answer");
        }
    }
}
