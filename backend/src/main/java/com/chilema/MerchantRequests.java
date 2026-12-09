package com.chilema;

import jakarta.validation.constraints.*;
import java.util.List;

public final class MerchantRequests {
  private MerchantRequests() {}

  public static final String IMAGE_PATTERN =
      "^(?:[a-z0-9][a-z0-9_-]{0,31}|/images/(?![^?#]*\\.\\.)(?:[A-Za-z0-9_-]+/)*[A-Za-z0-9_.-]+|https://[a-zA-Z0-9.-]+(?::[0-9]{1,5})?(?:[/?#][^\\s\\\\\\x22'<>]*)?)$";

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
      @NotBlank @Pattern(regexp = "MERCHANT") String fulfillmentMode,
      @Size(max = 240) @Pattern(regexp = IMAGE_PATTERN) String image,
      Boolean autoAccept) {
    public UpdateStore(
        String name,
        String category,
        String description,
        boolean open,
        long deliveryFee,
        long packagingFee,
        long minSpend,
        long discountThreshold,
        long discountAmount,
        int etaMinutes,
        String fulfillmentMode,
        String image) {
      this(
          name,
          category,
          description,
          open,
          deliveryFee,
          packagingFee,
          minSpend,
          discountThreshold,
          discountAmount,
          etaMinutes,
          fulfillmentMode,
          image,
          null);
    }
  }

  public record CreateProduct(
      @NotBlank @Size(max = 100) String name,
      @NotBlank @Size(max = 300) String description,
      @NotBlank @Size(max = 32) String category,
      @Size(max = 200) String tags,
      @NotBlank @Size(max = 240) @Pattern(regexp = IMAGE_PATTERN)
          String image,
      boolean active,
      @NotBlank @Size(max = 64) String skuName,
      @Min(1) @Max(1000000) long price,
      @Min(0) @Max(99999) int onHand,
      Integer spiceLevel,
      Boolean ingredientsKnown,
      @Size(max = 30) List<@NotBlank @Size(max = 32) String> ingredients) {}

  public record UpdateProduct(
      @NotBlank @Size(max = 100) String name,
      @NotBlank @Size(max = 300) String description,
      @NotBlank @Size(max = 32) String category,
      @Size(max = 200) String tags,
      @NotBlank @Size(max = 240) @Pattern(regexp = IMAGE_PATTERN)
          String image,
      boolean active,
      Integer spiceLevel,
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
