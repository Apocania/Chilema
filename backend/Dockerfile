FROM maven:3.9.11-eclipse-temurin-21 AS build
RUN apt-get update && apt-get install -y --no-install-recommends unzip && rm -rf /var/lib/apt/lists/*
WORKDIR /build
COPY pom.xml .
COPY mvnw .
COPY .mvn .mvn
COPY src src
RUN --mount=type=cache,target=/root/.m2 chmod +x mvnw && ./mvnw -B package -DskipTests
FROM eclipse-temurin:21.0.9_10-jre-jammy
WORKDIR /app
RUN groupadd --system chilema && useradd --system --gid chilema chilema
COPY --from=build /build/target/chilema-api-1.0.0.jar app.jar
USER chilema
EXPOSE 8080
ENTRYPOINT ["java","-XX:MaxRAMPercentage=70","-jar","/app/app.jar"]
