package com.chilema;

import java.util.List;

public final class Pricing {
  private Pricing() {}

  public record Line(long price, int quantity) {}

  public record Totals(
      long subtotal,
      long packagingFee,
      long deliveryFee,
      long storeDiscount,
      long couponDiscount,
      long total) {}

  public static Totals calculate(
      List<Line> lines,
      long packagingPerUnit,
      long delivery,
      long threshold,
      long discount,
      long couponThreshold,
      long couponDiscount) {
    if (lines.isEmpty()
        || packagingPerUnit < 0
        || delivery < 0
        || threshold < 0
        || discount < 0
        || couponThreshold < 0
        || couponDiscount < 0) throw new IllegalArgumentException("无效报价输入");
    long subtotal = 0, units = 0;
    for (var line : lines) {
      if (line.price <= 0 || line.quantity < 1 || line.quantity > 99)
        throw new IllegalArgumentException("无效商品或数量");
      subtotal = Math.addExact(subtotal, Math.multiplyExact(line.price, line.quantity));
      units = Math.addExact(units, line.quantity);
    }
    long storeDiscount = subtotal >= threshold ? Math.min(subtotal, discount) : 0;
    long coupon =
        subtotal >= couponThreshold ? Math.min(subtotal - storeDiscount, couponDiscount) : 0;
    long packaging = Math.multiplyExact(packagingPerUnit, units);
    long total =
        Math.addExact(Math.addExact(subtotal - storeDiscount - coupon, packaging), delivery);
    return new Totals(subtotal, packaging, delivery, storeDiscount, coupon, total);
  }
}
