package com.chilema;

import static org.junit.jupiter.api.Assertions.*;

import java.util.List;
import org.junit.jupiter.api.Test;

class PricingTest {
  @Test
  void budgetIncludesPackagingAndDelivery() {
    var total =
        Pricing.calculate(List.of(new Pricing.Line(2200, 1)), 200, 300, 3500, 500, 2000, 400);
    assertEquals(2300, total.total());
    assertEquals(400, total.couponDiscount());
  }

  @Test
  void thresholdsUseGoodsSubtotalBeforeDiscounts() {
    var total =
        Pricing.calculate(List.of(new Pricing.Line(1800, 2)), 200, 300, 3500, 500, 3500, 600);
    assertEquals(3600, total.subtotal());
    assertEquals(3200, total.total());
  }

  @Test
  void discountsNeverCoverPackagingOrDelivery() {
    var total = Pricing.calculate(List.of(new Pricing.Line(100, 1)), 200, 300, 0, 90, 0, 500);
    assertEquals(10, total.couponDiscount());
    assertEquals(500, total.total());
  }

  @Test
  void feesDoNotHelpReachCouponThreshold() {
    var total =
        Pricing.calculate(List.of(new Pricing.Line(1800, 1)), 200, 300, 3500, 500, 2000, 400);
    assertEquals(0, total.couponDiscount());
    assertEquals(2300, total.total());
  }

  @Test
  void rejectsInvalidQuantities() {
    assertThrows(
        IllegalArgumentException.class,
        () -> Pricing.calculate(List.of(new Pricing.Line(100, 0)), 0, 0, 0, 0, 0, 0));
    assertThrows(
        IllegalArgumentException.class,
        () -> Pricing.calculate(List.of(new Pricing.Line(100, 100)), 0, 0, 0, 0, 0, 0));
  }

  @Test
  void preventsLongOverflow() {
    assertThrows(
        ArithmeticException.class,
        () -> Pricing.calculate(List.of(new Pricing.Line(Long.MAX_VALUE, 2)), 0, 0, 0, 0, 0, 0));
  }

  @Test
  void noEmptyOrNegativeQuotes() {
    assertThrows(
        IllegalArgumentException.class, () -> Pricing.calculate(List.of(), 0, 0, 0, 0, 0, 0));
    assertThrows(
        IllegalArgumentException.class,
        () -> Pricing.calculate(List.of(new Pricing.Line(100, 1)), -1, 0, 0, 0, 0, 0));
  }
}
