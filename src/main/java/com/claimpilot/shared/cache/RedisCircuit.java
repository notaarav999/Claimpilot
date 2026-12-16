package com.claimpilot.shared.cache;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

import java.time.Duration;

/** The single circuit breaker in front of Redis; how long it stays open is {@code claimpilot.redis.circuit-open}. */
@Configuration(proxyBeanMethods = false)
@ConditionalOnProperty(name = "claimpilot.redis.enabled", havingValue = "true", matchIfMissing = true)
class RedisCircuit {

    @Bean
    CircuitGate redisGate(@Value("${claimpilot.redis.circuit-open:PT5S}") Duration openFor) {
        return new CircuitGate(openFor);
    }
}
