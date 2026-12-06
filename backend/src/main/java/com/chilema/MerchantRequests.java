package com.chilema;

import jakarta.validation.constraints.*;
import java.util.List;

public final class MerchantRequests {
  private MerchantRequests() {}

  public record UpdateStore(
      @NotBlank @Size(max = 100) String name,
      @NotBlank @Size(max = 32) String category,
      @NotBlank @Size(max = 240) String description,
      boolean open,
      @Min(0) @Max(100000) long deliveryFee,
      @Min(0) @Max(100000) long packagingFee,
      @Min(0) @Max(1000000) long minSpend,
      @Min(0) @Max(1000000) long discountThreshold,
      @Min(0) @Max(1000000) long discountAmount,
      @Min(5) @Max(180) int etaMinutes,
      @NotBlank @Pattern(regexp = "SIMULATED|MERCHANT") String fulfillmentMode) {}

  public record CreateProduct(
      @NotBlank @Size(max = 100) String name,
      @NotBlank @Size(max = 300) String description,
      @NotBlank @Size(max = 32) String category,
      @Size(max = 200) String tags,
      @NotBlank @Pattern(regexp = "rice|tomato|beef|soup|salad|sandwich|noodle|tea|lime")
          String image,
      boolean active,
      @NotBlank @Size(max = 64) String skuName,
      @Min(1) @Max(1000000) long price,
      @Min(0) @Max(99999) int onHand,
      @Min(0) @Max(3) Integer spiceLevel,
      Boolean ingredientsKnown,
      @Size(max = 30) List<@NotBlank @Size(max = 32) String> ingredients) {}

  public record UpdateProduct(
      @NotBlank @Size(max = 100) String name,
      @NotBlank @Size(max = 300) String description,
      @NotBlank @Size(max = 32) String category,
      @Size(max = 200) String tags,
      @NotBlank @Pattern(regexp = "rice|tomato|beef|soup|salad|sandwich|noodle|tea|lime")
          String image,
      boolean active,
      @Min(0) @Max(3) Integer spiceLevel,
      Boolean ingredientsKnown,
      @Size(max = 30) List<@NotBlank @Size(max = 32) String> ingredients) {}

  public record CreateSku(
      @NotBlank @Size(max = 64) String name,
      @Min(1) @Max(1000000) long price,
      @Min(0) @Max(99999) int onHand) {}

  public record UpdateSku(
      @NotBlank @Size(max = 64) String name, @Min(1) @Max(1000000) long price) {}

  public record AdjustInventory(@Min(0) @Max(99999) int onHand) {}
}
