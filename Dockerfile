FROM maven:3.10.2-eclipse-temurin-27-alpine AS build
WORKDIR /src
COPY pom.xml .
RUN mvn -q -B dependency:go-offline
COPY src ./src
RUN mvn -q -B -DskipTests package \
    && java -Djarmode=tools -jar target/claimpilot-*.jar extract --layers --launcher --destination /extracted

FROM eclipse-temurin:21-jre-alpine
# Pick up Alpine security fixes released after the base image was built.
RUN apk upgrade --no-cache \
    && addgroup -S claimpilot && adduser -S -G claimpilot -u 10001 claimpilot
WORKDIR /app
COPY --from=build /extracted/dependencies/ ./
COPY --from=build /extracted/spring-boot-loader/ ./
COPY --from=build /extracted/snapshot-dependencies/ ./
COPY --from=build /extracted/application/ ./
USER 10001
# Actuator lives on its own port (never published), so the API port exposes no operational endpoints.
ENV CLAIMPILOT_PORT=8080 \
    CLAIMPILOT_MANAGEMENT_PORT=8081 \
    JAVA_TOOL_OPTIONS="-XX:MaxRAMPercentage=75 -XX:+ExitOnOutOfMemoryError"
EXPOSE 8080
HEALTHCHECK --interval=5s --timeout=3s --start-period=90s --retries=12 \
    CMD wget -qO- "http://localhost:${CLAIMPILOT_MANAGEMENT_PORT}/actuator/health/readiness" | grep -q UP || exit 1
ENTRYPOINT ["java", "org.springframework.boot.loader.launch.JarLauncher"]
