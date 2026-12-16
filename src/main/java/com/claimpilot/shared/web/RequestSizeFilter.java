package com.claimpilot.shared.web;

import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.boot.web.servlet.FilterRegistrationBean;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.Ordered;
import org.springframework.http.HttpStatus;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;

/**
 * Rejects oversized JSON bodies up front (413) based on Content-Length. Every API body here is a few kilobytes;
 * documents go straight to object storage through presigned URLs, never through this service, so a large body is
 * either a mistake or an attempt to exhaust memory. (A chunked body without Content-Length is bounded by Tomcat's
 * own limits.)
 */
public final class RequestSizeFilter extends OncePerRequestFilter {

    public static final long MAX_BYTES = 256 * 1024;

    private final ObjectMapper json;

    public RequestSizeFilter(ObjectMapper json) {
        this.json = json;
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        if (request.getContentLengthLong() > MAX_BYTES) {
            ProblemWriter.write(response, json, HttpStatus.PAYLOAD_TOO_LARGE, "payload-too-large",
                    "request bodies are limited to " + MAX_BYTES / 1024 + " KiB");
            return;
        }
        chain.doFilter(request, response);
    }

    @Configuration(proxyBeanMethods = false)
    static class Registration {
        @Bean
        FilterRegistrationBean<RequestSizeFilter> requestSizeFilter(ObjectMapper json) {
            var reg = new FilterRegistrationBean<>(new RequestSizeFilter(json));
            reg.setOrder(Ordered.HIGHEST_PRECEDENCE + 20);
            return reg;
        }
    }
}
