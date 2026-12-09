package com.chilema;

import static com.chilema.Data.*;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import tools.jackson.databind.json.JsonMapper;

class MerchantServiceTest {
  private Db db;
  private CatalogService catalog;
  private OrderService orders;
  private MerchantService service;

  @BeforeEach
  void setup() {
    db = mock(Db.class);
    catalog = mock(CatalogService.class);
    orders = mock(OrderService.class);
    service =
        new MerchantService(
            db, catalog, orders, new Json(JsonMapper.builder().build()));
  }

  @Test
  void rejectsCrossStoreAccess() {
    when(db.ownsStore(10L, 2L)).thenReturn(0);
    var error =
        assertThrows(
            ApiException.class,
            () -> service.adjustInventory(10L, 2L, 2011L, new MerchantRequests.AdjustInventory(20)));
    assertEquals(403, error.status);
    assertEquals("STORE_FORBIDDEN", error.code);
    verifyNoInteractions(catalog);
  }

  @Test
  void inventoryAdjustmentNeverDropsBelowReservedAndEvictsCacheOnSuccess() {
    when(db.ownsStore(10L, 1L)).thenReturn(1);
    when(db.lockSku(1011L))
        .thenReturn(
            map(
                "sku_id", 1011L,
                "store_id", 1L,
                "product_name", "照烧鸡腿饭",
                "sku_name", "标准份",
                "on_hand", 10,
                "reserved", 4,
                "available", 6));
    when(db.setInventoryOnHand(1011L, 2)).thenReturn(0);

    var conflict =
        assertThrows(
            ApiException.class,
            () -> service.adjustInventory(10L, 1L, 1011L, new MerchantRequests.AdjustInventory(2)));
    assertEquals(409, conflict.status);
    assertEquals("INVENTORY_BELOW_RESERVED", conflict.code);
    verify(catalog, never()).evictMenu(anyLong());

    when(db.setInventoryOnHand(1011L, 15)).thenReturn(1);
    when(db.lockSku(1011L))
        .thenReturn(
            map(
                "sku_id", 1011L,
                "store_id", 1L,
                "product_name", "照烧鸡腿饭",
                "sku_name", "标准份",
                "on_hand", 10,
                "reserved", 4,
                "available", 6))
        .thenReturn(
            map(
                "sku_id", 1011L,
                "store_id", 1L,
                "product_name", "照烧鸡腿饭",
                "sku_name", "标准份",
                "on_hand", 15,
                "reserved", 4,
                "available", 11));

    var updated = service.adjustInventory(10L, 1L, 1011L, new MerchantRequests.AdjustInventory(15));
    assertEquals(15L, n(updated, "onHand"));
    assertEquals(11L, n(updated, "available"));
    verify(catalog, times(1)).evictMenu(1L);
    verify(db, times(1))
        .insertMerchantAudit(eq(10L), eq(1L), eq("ADJUST_INVENTORY"), eq("SKU"), eq("1011"), any());
  }

  @Test
  void storeRejectsInvalidDiscountAndSimulatedFulfillment() {
    when(db.ownsStore(10L, 1L)).thenReturn(1);
    var badDiscount =
        new MerchantRequests.UpdateStore(
            "一碗好饭", "家常菜", "描述", true, 300, 200, 1500, 1000, 2000, 25, "MERCHANT", null);
    var err = assertThrows(ApiException.class, () -> service.updateStore(10L, 1L, badDiscount));
    assertEquals(400, err.status);
    assertEquals("INVALID_DISCOUNT", err.code);

    when(db.lockStore(1L)).thenReturn(map("id", 1L, "is_open", true));
    var simulated =
        new MerchantRequests.UpdateStore(
            "一碗好饭", "家常菜", "描述", true, 300, 200, 1500, 3500, 500, 25, "SIMULATED", null);
    var error = assertThrows(ApiException.class, () -> service.updateStore(10L, 1L, simulated));
    assertEquals("INVALID_FULFILLMENT_MODE", error.code);
    verify(db, never()).updateStore(any());
  }

  @Test
  void merchantAcceptanceOnlyRecordsTheFirstSuccessfulTransition() {
    when(db.ownsStore(10L, 1L)).thenReturn(1);
    var order = map("id", "order-1", "store_id", 1L, "payment_state", "PAID",
        "delivery_mode", "RIDER", "fulfillment_state", "NOT_STARTED");
    when(db.lockOrder("order-1")).thenReturn(order);
    when(db.orderById("order-1")).thenReturn(order);
    when(orders.view(order)).thenReturn(map("id", "order-1", "fulfillmentState", "ACCEPTED"));

    assertEquals("ACCEPTED", s(service.acceptOrder(10L, 1L, "order-1"), "fulfillmentState"));
    order.put("fulfillment_state", "ACCEPTED");
    service.acceptOrder(10L, 1L, "order-1");
    verify(db).fulfillment("order-1", "ACCEPTED", -1);
    verify(orders).event("order-1", "order.status_changed");
    verify(db).insertMerchantAudit(eq(10L), eq(1L), eq("ORDER_ACCEPT"), eq("ORDER"), eq("order-1"), any());
  }

  @Test
  @SuppressWarnings("unchecked")
  void productDietaryAttributesValidateKnownFlagAndBumpVersionOnChange() {
    when(db.ownsStore(10L, 1L)).thenReturn(1);
    when(db.store(1L)).thenReturn(map("id", 1L));
    var invalid =
        new MerchantRequests.CreateProduct(
            "黑椒鸡排饭", "嫩煎鸡排配米饭", "招牌菜", "不辣", "rice", true, "标准份", 2400, 20, 0, true, List.of());
    var err = assertThrows(ApiException.class, () -> service.createProduct(10L, 1L, invalid));
    assertEquals(400, err.status);
    assertEquals("INVALID_INGREDIENTS", err.code);

    when(db.lockProduct(101L))
        .thenReturn(
            map(
                "id", 101L,
                "store_id", 1L,
                "spice_level", 0,
                "ingredients_known", true,
                "ingredients", "[\"鸡肉\",\"大米\"]",
                "attributes_version", 2L));

    var unchanged =
        new MerchantRequests.UpdateProduct(
            "照烧鸡腿饭", "招牌饭", "招牌菜", "不辣", "rice", false, 0, true, List.of("鸡肉", "大米"));
    var resSame = service.updateProduct(10L, 1L, 101L, unchanged);
    assertEquals(2L, n(resSame, "attributesVersion"));

    var changed =
        new MerchantRequests.UpdateProduct(
            "香辣鸡腿饭", "招牌辣饭", "招牌菜", "微辣", "rice", true, 1, true, List.of("鸡肉", "大米", "辣椒"));
    var resChanged = service.updateProduct(10L, 1L, 101L, changed);
    assertEquals(3L, n(resChanged, "attributesVersion"));
    assertFalse(resChanged.containsKey("spiceLevel"));
    assertEquals(true, resChanged.get("ingredientsKnown"));
    assertEquals(List.of("鸡肉", "大米", "辣椒"), resChanged.get("ingredients"));

    ArgumentCaptor<Map<String, Object>> captor = ArgumentCaptor.forClass(Map.class);
    verify(db, times(2)).updateProduct(captor.capture());
    assertEquals(0, captor.getAllValues().get(0).get("attributesBump"));
    assertEquals(1, captor.getAllValues().get(1).get("attributesBump"));
    assertEquals("[\"鸡肉\",\"大米\",\"辣椒\"]", captor.getAllValues().get(1).get("ingredients"));
    verify(catalog, times(2)).evictMenu(1L);
  }
}
