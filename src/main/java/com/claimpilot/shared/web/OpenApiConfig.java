package com.claimpilot.shared.web;

import com.claimpilot.shared.security.Caller;
import io.swagger.v3.oas.models.Components;
import io.swagger.v3.oas.models.OpenAPI;
import io.swagger.v3.oas.models.info.Info;
import io.swagger.v3.oas.models.info.License;
import io.swagger.v3.oas.models.media.Content;
import io.swagger.v3.oas.models.media.MediaType;
import io.swagger.v3.oas.models.media.Schema;
import io.swagger.v3.oas.models.media.StringSchema;
import io.swagger.v3.oas.models.responses.ApiResponse;
import io.swagger.v3.oas.models.security.SecurityRequirement;
import io.swagger.v3.oas.models.security.SecurityScheme;
import org.springdoc.core.customizers.OperationCustomizer;
import org.springdoc.core.utils.SpringDocUtils;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

import java.util.LinkedHashMap;
import java.util.Map;

/**
 * Generated API documentation (OpenAPI 3) at {@code /v3/api-docs} and Swagger UI at {@code /swagger-ui.html}.
 * Turn it off in production with {@code CLAIMPILOT_API_DOCS=false}.
 *
 * <p>Three things make the generated document accurate rather than merely present: the resolved {@link Caller}
 * argument (taken from the bearer token) is hidden so it is not documented as a query parameter, every error is
 * documented once as {@code application/problem+json}, and the bearer scheme is applied to every operation.
 */
@Configuration(proxyBeanMethods = false)
class OpenApiConfig {

    static {
        SpringDocUtils.getConfig().addRequestWrapperToIgnore(Caller.class);
    }

    @Bean
    OpenAPI claimPilotOpenApi() {
        Map<String, Schema> schemas = new LinkedHashMap<>();
        schemas.put("Problem", new Schema<>().type("object")
                .description("RFC 9457 problem details. `code` is a stable machine-readable identifier.")
                .addProperty("type", new StringSchema().example("urn:claimpilot:problem:not-found"))
                .addProperty("title", new StringSchema().example("Not Found"))
                .addProperty("status", new Schema<Integer>().type("integer").example(404))
                .addProperty("detail", new StringSchema().example("claim not found"))
                .addProperty("code", new StringSchema().example("not-found"))
                .addProperty("correlationId", new StringSchema()
                        .description("Quote this when reporting a problem; it appears in every log line of the request")));
        return new OpenAPI()
                .info(new Info().title("ClaimPilot API").version("v1")
                        .description("""
                                Insurance policies and claims: versioned rating, bitemporal policies, idempotent \
                                payments, rule-based claim triage with an approval chain, partitioned renewals.

                                **Conventions.** Money is an integer in minor units (paise). Times are ISO-8601 UTC. \
                                Errors are `application/problem+json`. Unsafe operations that move money accept an \
                                `Idempotency-Key` header: repeating a request with the same key and body returns the \
                                stored response with `Idempotent-Replayed: true`. List endpoints return a plain JSON \
                                array and put paging metadata in `X-Total-Count`, `X-Page`, `X-Page-Size`, \
                                `X-Total-Pages` and `Link` headers. Every response carries `X-Correlation-Id`.""")
                        .license(new License().name("MIT").url("https://opensource.org/licenses/MIT")))
                .components(new Components().schemas(schemas).addSecuritySchemes("bearer",
                        new SecurityScheme().type(SecurityScheme.Type.HTTP).scheme("bearer").bearerFormat("JWT")))
                .addSecurityItem(new SecurityRequirement().addList("bearer"));
    }

    /** Adds the shared error responses to every operation that does not describe them itself. */
    @Bean
    OperationCustomizer standardErrors() {
        return (operation, handlerMethod) -> {
            var responses = operation.getResponses();
            addError(responses, "400", "Invalid request (validation-failed, invalid-request, ...)");
            addError(responses, "401", "Missing, expired or wrongly addressed bearer token");
            addError(responses, "403", "Authenticated, but the role does not allow this");
            addError(responses, "404", "Not found, or not visible to the caller");
            addError(responses, "500", "Unexpected error; quote the correlationId");
            return operation;
        };
    }

    private static void addError(io.swagger.v3.oas.models.responses.ApiResponses responses, String status,
                                 String description) {
        if (responses != null && !responses.containsKey(status)) {
            responses.addApiResponse(status, new ApiResponse().description(description).content(new Content()
                    .addMediaType("application/problem+json", new MediaType()
                            .schema(new Schema<>().$ref("#/components/schemas/Problem")))));
        }
    }
}
