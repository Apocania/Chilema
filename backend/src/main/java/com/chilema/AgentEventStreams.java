package com.chilema;

import static com.chilema.Data.*;

import java.util.concurrent.CopyOnWriteArrayList;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

@Component
public class AgentEventStreams {
  private static class Subscription {
    final long user;
    final String conversation;
    final SseEmitter emitter;
    long after, lastHeartbeat = 0;

    Subscription(long user, String conversation, long after, SseEmitter emitter) {
      this.user = user;
      this.conversation = conversation;
      this.after = after;
      this.emitter = emitter;
    }
  }

  private final AgentStore store;
  private final CopyOnWriteArrayList<Subscription> subscriptions = new CopyOnWriteArrayList<>();

  public AgentEventStreams(AgentStore store) {
    this.store = store;
  }

  public SseEmitter open(long user, String conversation, long after) {
    store.conversation(user, conversation);
    if (after < 0) throw new ApiException(400, "INVALID_CURSOR", "事件游标无效");
    if (subscriptions.stream().filter(s -> s.user == user).count() >= 8)
      throw new ApiException(429, "TOO_MANY_STREAMS", "打开的会话连接较多，请关闭部分页面");
    var emitter = new SseEmitter(15 * 60 * 1000L);
    var sub = new Subscription(user, conversation, after, emitter);
    emitter.onCompletion(() -> subscriptions.remove(sub));
    emitter.onTimeout(
        () -> {
          subscriptions.remove(sub);
          emitter.complete();
        });
    emitter.onError(e -> subscriptions.remove(sub));
    subscriptions.add(sub);
    return emitter;
  }

  public void delta(String conversation, Object payload) {
    for (var sub : subscriptions)
      if (sub.conversation.equals(conversation)) {
        try {
          sub.emitter.send(SseEmitter.event().name("delta").data(payload));
        } catch (Exception e) {
          subscriptions.remove(sub);
          sub.emitter.complete();
        }
      }
  }

  @Scheduled(fixedDelay = 1000)
  public void publish() {
    for (var sub : subscriptions) {
      try {
        for (var event : store.events(sub.user, sub.conversation, sub.after)) {
          sub.emitter.send(
              SseEmitter.event().id(Long.toString(n(event, "seq"))).name("agent").data(event));
          sub.after = n(event, "seq");
        }
        if (System.currentTimeMillis() - sub.lastHeartbeat > 15000) {
          sub.emitter.send(SseEmitter.event().comment("keepalive"));
          sub.lastHeartbeat = System.currentTimeMillis();
        }
      } catch (Exception e) {
        subscriptions.remove(sub);
        sub.emitter.complete();
      }
    }
  }
}
