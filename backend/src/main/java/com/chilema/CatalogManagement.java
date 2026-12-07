package com.chilema;

import java.util.Map;

/** Shared catalog/inventory management boundary for merchant operations. */
public interface CatalogManagement {
  Map<String, Object> updateStore(long userId, long storeId, MerchantRequests.UpdateStore request);

  Map<String, Object> createProduct(
      long userId, long storeId, MerchantRequests.CreateProduct request);

  Map<String, Object> updateProduct(
      long userId, long storeId, long productId, MerchantRequests.UpdateProduct request);

  Map<String, Object> createSku(
      long userId, long storeId, long productId, MerchantRequests.CreateSku request);

  Map<String, Object> updateSku(
      long userId, long storeId, long skuId, MerchantRequests.UpdateSku request);

  Map<String, Object> adjustInventory(
      long userId, long storeId, long skuId, MerchantRequests.AdjustInventory request);
}
