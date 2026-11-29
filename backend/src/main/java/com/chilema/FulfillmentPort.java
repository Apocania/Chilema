package com.chilema;

/** Shared state-transition boundary for the simulator and a future merchant/delivery adapter. */
public interface FulfillmentPort {
  void accept(String orderId);

  void prepare(String orderId);

  void collect(String orderId);

  void complete(String orderId);
}
