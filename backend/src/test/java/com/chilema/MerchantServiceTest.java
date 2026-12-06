package com.chilema;

import static com.chilema.Data.*;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

class MerchantServiceTest {
  private Db db;
  private CatalogService catalog;
  private FulfillmentService fulfillment;
  private OrderService orders;
  private MerchantService service;

  @BeforeEach
  void setup() {
    db = mock(Db.class);
    catalog = mock(CatalogService.class);
    fulfillment = mock(FulfillmentService.class);
    orders = mock(OrderService.class);
    service = new MerchantService(db, catalog, fulfillment, orders);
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
  void storeFulfillmentModeSwitchesPauseOrResumeSimulatorAndRejectInvalidDiscount() {
    when(db.ownsStore(10L, 1L)).thenReturn(1);
    var badDiscount =
        new MerchantRequests.UpdateStore(
            "一碗好饭", "家常菜", "描述", true, 300, 200, 1500, 1000, 2000, 25, "MERCHANT");
    var err = assertThrows(ApiException.class, () -> service.updateStore(10L, 1L, badDiscount));
    assertEquals(400, err.status);
    assertEquals("INVALID_DISCOUNT", err.code);

    var storeRow =
        map(
            "id", 1L,
            "name", "一碗好饭",
            "category", "家常菜",
            "description", "描述",
            "image", "rice",
            "is_open", true,
            "delivery_fee", 300L,
            "packaging_fee", 200L,
            "min_spend", 1500L,
            "discount_threshold", 3500L,
            "discount_amount", 500L,
            "eta_minutes", 25,
            "fulfillment_mode", "SIMULATED",
            "version", 1L);
    when(db.lockStore(1L)).thenReturn(storeRow);
    when(db.store(1L)).thenReturn(storeRow);
    when(catalog.storeView(any())).thenReturn(map("id", 1L, "fulfillmentMode", "MERCHANT"));

    var switchToMerchant =
        new MerchantRequests.UpdateStore(
            "一碗好饭", "家常菜", "描述", true, 300, 200, 1500, 3500, 500, 25, "MERCHANT");
    service.updateStore(10L, 1L, switchToMerchant);
    verify(db, times(1)).pauseStoreAutoFulfillment(1L);
    verify(catalog, times(1)).evictMenu(1L);
  }

  @Test
  void merchantOrderActionsRequireMerchantModeAndDelegateToFulfillment() {
    when(db.ownsStore(10L, 1L)).thenReturn(1);
    when(db.lockOrder("order-1"))
        .thenReturn(map("id", "order-1", "store_id", 1L, "payment_state", "PAID"));
    when(db.storeFulfillmentMode(1L)).thenReturn("SIMULATED");

    var blocked =
        assertThrows(ApiException.class, () -> service.acceptOrder(10L, 1L, "order-1"));
    assertEquals(409, blocked.status);
    assertEquals("SIMULATED_FULFILLMENT_ACTIVE", blocked.code);
    verifyNoInteractions(fulfillment);

    when(db.storeFulfillmentMode(1L)).thenReturn("MERCHANT");
    when(db.orderById("order-1")).thenReturn(map("id", "order-1", "store_id", 1L));
    when(orders.view(any())).thenReturn(map("id", "order-1", "fulfillmentState", "ACCEPTED"));

    var accepted = service.acceptOrder(10L, 1L, "order-1");
    assertEquals("ACCEPTED", s(accepted, "fulfillmentState"));
    verify(fulfillment, times(1)).merchantAccept("order-1");
    verify(db, times(1))
        .insertMerchantAudit(eq(10L), eq(1L), eq("ORDER_ACCEPT"), eq("ORDER"), eq("order-1"), any());
  }
}
