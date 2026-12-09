package com.chilema;

import static com.chilema.Data.*;

import jakarta.validation.Valid;
import java.net.URI;
import java.util.*;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/merchant")
public class MerchantController {
  private final MerchantService merchant;
  private final ProductSpecifications specifications;

  public MerchantController(MerchantService merchant, ProductSpecifications specifications) {
    this.merchant = merchant;
    this.specifications = specifications;
  }

  @PutMapping("/stores/{storeId}/products/{productId}/specifications")
  Object specifications(
      @AuthenticationPrincipal SecurityConfig.User user,
      @PathVariable long storeId,
      @PathVariable long productId,
      @Valid @RequestBody ProductSpecifications.Update input) {
    return specifications.update(user.id(), storeId, productId, input);
  }

  @GetMapping("/stores")
  Object stores(@AuthenticationPrincipal SecurityConfig.User user) {
    return merchant.stores(user.id());
  }

  @PatchMapping("/stores/{storeId}")
  Object updateStore(
      @AuthenticationPrincipal SecurityConfig.User user,
      @PathVariable long storeId,
      @Valid @RequestBody MerchantRequests.UpdateStore request) {
    return merchant.updateStore(user.id(), storeId, request);
  }

  @GetMapping("/stores/{storeId}/catalog")
  Object catalog(@AuthenticationPrincipal SecurityConfig.User user, @PathVariable long storeId) {
    return merchant.catalog(user.id(), storeId);
  }

  @PostMapping("/stores/{storeId}/products")
  ResponseEntity<Map<String, Object>> createProduct(
      @AuthenticationPrincipal SecurityConfig.User user,
      @PathVariable long storeId,
      @Valid @RequestBody MerchantRequests.CreateProduct request) {
    var created = merchant.createProduct(user.id(), storeId, request);
    return ResponseEntity.created(
            URI.create("/api/v1/merchant/stores/" + storeId + "/products/" + n(created, "id")))
        .body(created);
  }

  @PatchMapping("/stores/{storeId}/products/{productId}")
  Object updateProduct(
      @AuthenticationPrincipal SecurityConfig.User user,
      @PathVariable long storeId,
      @PathVariable long productId,
      @Valid @RequestBody MerchantRequests.UpdateProduct request) {
    return merchant.updateProduct(user.id(), storeId, productId, request);
  }

  @PostMapping("/stores/{storeId}/products/{productId}/skus")
  ResponseEntity<Map<String, Object>> createSku(
      @AuthenticationPrincipal SecurityConfig.User user,
      @PathVariable long storeId,
      @PathVariable long productId,
      @Valid @RequestBody MerchantRequests.CreateSku request) {
    var created = merchant.createSku(user.id(), storeId, productId, request);
    return ResponseEntity.created(
            URI.create("/api/v1/merchant/stores/" + storeId + "/skus/" + n(created, "id")))
        .body(created);
  }

  @PatchMapping("/stores/{storeId}/skus/{skuId}")
  Object updateSku(
      @AuthenticationPrincipal SecurityConfig.User user,
      @PathVariable long storeId,
      @PathVariable long skuId,
      @Valid @RequestBody MerchantRequests.UpdateSku request) {
    return merchant.updateSku(user.id(), storeId, skuId, request);
  }

  @PatchMapping("/stores/{storeId}/skus/{skuId}/inventory")
  Object adjustInventory(
      @AuthenticationPrincipal SecurityConfig.User user,
      @PathVariable long storeId,
      @PathVariable long skuId,
      @Valid @RequestBody MerchantRequests.AdjustInventory request) {
    return merchant.adjustInventory(user.id(), storeId, skuId, request);
  }

  @GetMapping("/stores/{storeId}/orders")
  Object orders(
      @AuthenticationPrincipal SecurityConfig.User user,
      @PathVariable long storeId,
      @RequestParam(defaultValue = "ALL") String status) {
    return merchant.orders(user.id(), storeId, status);
  }

  @PostMapping("/stores/{storeId}/orders/{orderId}/accept")
  Object acceptOrder(
      @AuthenticationPrincipal SecurityConfig.User user,
      @PathVariable long storeId,
      @PathVariable String orderId) {
    return merchant.acceptOrder(user.id(), storeId, orderId);
  }

  @PostMapping("/stores/{storeId}/orders/{orderId}/prepare")
  Object prepareOrder(
      @AuthenticationPrincipal SecurityConfig.User user,
      @PathVariable long storeId,
      @PathVariable String orderId) {
    return merchant.prepareOrder(user.id(), storeId, orderId);
  }

  @PostMapping("/stores/{storeId}/orders/{orderId}/dispatch")
  Object dispatchOrder(
      @AuthenticationPrincipal SecurityConfig.User user,
      @PathVariable long storeId,
      @PathVariable String orderId) {
    return merchant.dispatchOrder(user.id(), storeId, orderId);
  }

  @GetMapping("/stores/{storeId}/audit-logs")
  Object auditLogs(@AuthenticationPrincipal SecurityConfig.User user, @PathVariable long storeId) {
    return merchant.auditLogs(user.id(), storeId);
  }

  @GetMapping("/stores/{storeId}/analytics")
  Object analytics(
      @AuthenticationPrincipal SecurityConfig.User user,
      @PathVariable long storeId,
      @RequestParam(defaultValue = "7") int days) {
    return merchant.analytics(user.id(), storeId, Math.clamp(days, 1, 30));
  }
}
