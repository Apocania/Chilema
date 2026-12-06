package com.chilema;

import static com.chilema.Data.*;
import static org.junit.jupiter.api.Assertions.*;

import java.util.*;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;

class AgentToolContractTest {
  @Test
  void rawTypesAndNestedFieldsMustMatchTheSharedContract() throws Exception {
    var contract = new AgentToolContract(new Json(JsonMapper.builder().build()));
    for (Object invalid : List.of(1.9, "1", true)) {
      var args =
          map(
              "items",
              List.of(map("skuId", 1011, "quantity", invalid, "note", "")),
              "addressId",
              1,
              "couponId",
              null);
      assertEquals(
          "INVALID_TOOL_ARGUMENTS",
          assertThrows(ApiException.class, () -> contract.validate("quote_selection", args)).code);
      assertThrows(
          ApiException.class, () -> contract.validate("set_constraints", map("budget", invalid)));
    }
    assertThrows(
        ApiException.class,
        () ->
            contract.validate(
                "quote_selection",
                map(
                    "items",
                    List.of(map("skuId", 1011, "quantity", 1, "note", "", "price", 1)),
                    "addressId",
                    1,
                    "couponId",
                    null)));
    assertThrows(
        ApiException.class,
        () ->
            contract.validate(
                "quote_selection",
                map(
                    "items",
                    List.of(map("skuId", 1011, "quantity", 1, "note", 123)),
                    "addressId",
                    1,
                    "couponId",
                    null)));
    assertThrows(ApiException.class, () -> contract.validate("pay_order", map()));
    assertDoesNotThrow(() -> contract.validate("set_constraints", map("budget", null)));
    assertDoesNotThrow(
        () ->
            contract.validate(
                "quote_selection",
                map(
                    "items",
                    List.of(map("skuId", 1011, "quantity", 2, "note", "")),
                    "addressId",
                    1,
                    "couponId",
                    null)));
  }
}
