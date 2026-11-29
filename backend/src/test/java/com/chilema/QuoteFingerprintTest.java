package com.chilema;

import static com.chilema.Data.*;
import static org.junit.jupiter.api.Assertions.*;

import java.util.*;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;

class QuoteFingerprintTest {
  final Json json = new Json(JsonMapper.builder().build());

  @Test
  void databaseMapIterationOrderDoesNotInvalidateUnchangedQuote() {
    var first =
        map(
            "items",
            List.of(map("skuId", 1011, "quantity", 1, "price", 2200)),
            "address",
            map("id", 1, "detail", "演示地址"));
    var second =
        map(
            "address",
            map("detail", "演示地址", "id", 1L),
            "items",
            List.of(map("price", 2200L, "quantity", 1L, "skuId", 1011L)));
    assertEquals(hash(json.canonical(first)), hash(json.canonical(second)));
  }

  @Test
  void priceOrQuantityChangeInvalidatesQuote() {
    var old = map("skuId", 1011, "quantity", 1, "price", 2200);
    assertNotEquals(
        hash(json.canonical(old)),
        hash(json.canonical(map("skuId", 1011, "quantity", 1, "price", 2300))));
    assertNotEquals(
        hash(json.canonical(old)),
        hash(json.canonical(map("skuId", 1011, "quantity", 2, "price", 2200))));
  }
}
