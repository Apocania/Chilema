package com.chilema;

import static com.chilema.Data.*;

import java.util.List;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.*;

@Service
public class MerchantOnboardingService {
  private final Db db;
  private final SessionService sessions;
  private final CatalogService catalog;

  public record Opened(long userId, boolean created) {}

  public MerchantOnboardingService(Db db, SessionService sessions, CatalogService catalog) {
    this.db = db;
    this.sessions = sessions;
    this.catalog = catalog;
  }

  @Transactional
  public Opened open(long user, AuthRequests.Onboarding input) {
    var account = db.account(user);
    if (account == null || !sessions.matches(input.currentPassword(), s(account, "password_hash")))
      throw new ApiException(401, "BAD_CREDENTIALS", "当前密码不正确，请重新确认");
    db.lockUser(user);
    List<Long> existing = db.merchantStoreIds(user);
    if (!existing.isEmpty()) return new Opened(user, false);
    createStore(user, input.store());
    db.setMerchantRole(user);
    // Revoke before committing the role so no old credential can observe the elevated authority.
    db.deleteUserSessions(user);
    return new Opened(user, true);
  }

  @Transactional
  public long createStore(long user, AuthRequests.Store input) {
    db.lockSeed();
    long store = db.nextStoreId();
    db.insertNewStore(store, input.name(), input.category(), input.description());
    db.bindMerchantStore(user, store);
    db.insertMerchantAudit(user, store, "OPEN_STORE", "STORE", String.valueOf(store), "自助开店，初始休息中");
    TransactionSynchronizationManager.registerSynchronization(
        new TransactionSynchronization() {
          @Override
          public void afterCommit() {
            catalog.evictMenu(store);
          }
        });
    return store;
  }
}
