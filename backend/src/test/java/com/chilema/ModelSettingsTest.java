package com.chilema;

import static com.chilema.Data.*;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

import jakarta.validation.Validation;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import tools.jackson.databind.json.JsonMapper;

class ModelSettingsTest {
  @Test
  void remoteHttpIsRejectedAndRuntimeConfigCannotContainAProviderKey() {
    var jdbc = mock(JdbcTemplate.class);
    try (var factory = Validation.buildDefaultValidatorFactory()) {
      var models =
          new ModelSettingsService(
              jdbc,
              new Json(JsonMapper.builder().build()),
              factory.getValidator(),
              "http://127.0.0.1:9",
              "");
      var unsafe =
          new ModelSettingsService.Settings(
              true, "responses", "http://remote.invalid/v1", "model", "", 10, 1024, 8, 16, 120);
      assertEquals(
          "INVALID_MODEL_URL", assertThrows(ApiException.class, () -> models.save(unsafe)).code);
      verifyNoInteractions(jdbc);
      var row =
          map(
              "revision",
              1,
              "enabled",
              true,
              "protocol",
              "responses",
              "base_url",
              "https://provider.invalid/v1",
              "model",
              "model",
              "credential_ref",
              id());
      var config = models.runtime(row);
      assertTrue(config.containsKey("credentialRef"));
      assertFalse(config.containsKey("apiKey"));
      assertFalse(config.containsKey("key_cipher"));
    }
  }
}
