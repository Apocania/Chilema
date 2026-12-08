package com.chilema;

/** State transitions for the isolated lab fulfillment simulator. */
public interface FulfillmentPort {
  void accept(String orderId);

  void prepare(String orderId);

  void collect(String orderId);

  void complete(String orderId);
}
