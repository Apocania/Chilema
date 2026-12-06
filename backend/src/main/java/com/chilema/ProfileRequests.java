package com.chilema;

import jakarta.validation.Valid;
import jakarta.validation.constraints.*;

public final class ProfileRequests {
  private ProfileRequests() {}

  public record Feature(
      @NotBlank @Pattern(regexp = "CATEGORY|STORE|SPICE_MAX|PRICE_MAX|EXCLUDE_INGREDIENT")
          String key,
      @NotBlank @Size(max = 160) String value,
      @Pattern(regexp = "ALL|BREAKFAST|LUNCH|DINNER|LATE_NIGHT") String scene) {}

  public record Patch(
      @Min(0) long revision,
      @Valid Feature feature,
      Boolean learningEnabled,
      Boolean personalizationEnabled) {}

  public record Revision(@Min(0) long revision) {}

  public record Relearn(
      @Min(0) long revision,
      @NotBlank String key,
      @NotBlank String value,
      @Pattern(regexp = "ALL|BREAKFAST|LUNCH|DINNER|LATE_NIGHT") String scene) {}
}
