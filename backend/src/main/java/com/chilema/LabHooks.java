package com.chilema;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

/** Test checkpoints are inert unless explicitly enabled against the isolated lab database. */
@Component
public class LabHooks {
  private final JdbcTemplate jdbc;
  private final boolean enabled;

  public LabHooks(JdbcTemplate jdbc, @Value("${chilema.lab.enabled:false}") boolean enabled) {
    this.jdbc = jdbc;
    this.enabled = enabled;
  }

  public boolean simulatedDelivery(long storeId, String deliveryMode) {
    return enabled
        && "SIMULATED".equals(deliveryMode)
        && Boolean.TRUE.equals(
            jdbc.queryForObject(
                "SELECT EXISTS(SELECT 1 FROM lab_fixtures WHERE store_id=?)",
                Boolean.class,
                storeId));
  }

  private boolean take(long user, String kind) {
    return enabled
        && jdbc.update(
                "UPDATE lab_rules r JOIN lab_fixtures f ON r.run_id=f.run_id SET"
                    + " r.remaining=r.remaining-1 WHERE f.user_id=? AND r.kind=? AND r.remaining>0"
                    + " AND r.expires_at>UTC_TIMESTAMP(6)",
                user,
                kind)
            > 0;
  }

  public void quoteCreated(long user, String quote) {
    if (take(user, "quote-expired"))
      jdbc.update(
          "UPDATE quotes SET expires_at=DATE_SUB(UTC_TIMESTAMP(6),INTERVAL 1 SECOND) WHERE id=? AND"
              + " user_id=?",
          quote,
          user);
  }

  public void orderCreated(long user, String order) {
    if (take(user, "order-expired"))
      jdbc.update(
          "UPDATE orders SET expires_at=DATE_ADD(UTC_TIMESTAMP(6),INTERVAL 5 SECOND) WHERE id=? AND"
              + " user_id=?",
          order,
          user);
  }

  public void beforePaymentCommit(long user) {
    if (take(user, "payment-rollback"))
      throw new ApiException(503, "LAB_STORAGE_FAILURE", "验收场景：提交前发生存储异常，本次事务已回滚");
  }
}
