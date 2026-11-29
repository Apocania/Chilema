package com.chilema;

import static com.chilema.Data.*;

import com.rabbitmq.client.Channel;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.TimeUnit;
import org.slf4j.*;
import org.springframework.amqp.core.*;
import org.springframework.amqp.rabbit.annotation.RabbitListener;
import org.springframework.amqp.rabbit.connection.CorrelationData;
import org.springframework.amqp.rabbit.core.RabbitTemplate;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.*;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;

@Configuration
public class Messaging {
  static final String EXCHANGE = "chilema.events",
      QUEUE = "chilema.fulfillment",
      RETRY = "chilema.fulfillment.retry",
      DEAD = "chilema.dead";

  @Bean
  Declarables topology() {
    var exchange = new TopicExchange(EXCHANGE, true, false);
    var dead = new DirectExchange(DEAD, true, false);
    var queue =
        QueueBuilder.durable(QUEUE).deadLetterExchange(DEAD).deadLetterRoutingKey("failed").build();
    var retry =
        QueueBuilder.durable(RETRY)
            .ttl(5000)
            .deadLetterExchange(EXCHANGE)
            .deadLetterRoutingKey("order.retry")
            .build();
    var failed = QueueBuilder.durable("chilema.failed").build();
    return new Declarables(
        exchange,
        dead,
        queue,
        retry,
        failed,
        BindingBuilder.bind(queue).to(exchange).with("order.#"),
        BindingBuilder.bind(failed).to(dead).with("failed"));
  }

  @Component
  @ConditionalOnProperty(
      name = "chilema.workers-enabled",
      havingValue = "true",
      matchIfMissing = true)
  static class Workers {
    private static final Logger log = LoggerFactory.getLogger(Workers.class);
    private final Db db;
    private final Json json;
    private final RabbitTemplate rabbit;
    private final TransactionTemplate transactions;
    private final OrderService orders;
    private final FulfillmentService fulfillment;

    Workers(
        Db db,
        Json json,
        RabbitTemplate rabbit,
        TransactionTemplate transactions,
        OrderService orders,
        FulfillmentService fulfillment) {
      this.db = db;
      this.json = json;
      this.rabbit = rabbit;
      this.transactions = transactions;
      this.orders = orders;
      this.fulfillment = fulfillment;
    }

    @Scheduled(fixedDelay = 1000)
    public void relay() {
      try {
        var events =
            transactions.execute(
                status -> {
                  var rows = db.claimableEvents();
                  for (var row : rows) db.claimEvent(s(row, "id"));
                  return rows;
                });
        if (events == null) return;
        for (var event : events) {
          String id = s(event, "id");
          int attempt = (int) n(event, "attempts") + 1;
          try {
            Message message =
                MessageBuilder.withBody(s(event, "payload").getBytes(StandardCharsets.UTF_8))
                    .setContentType("application/json")
                    .setDeliveryMode(MessageDeliveryMode.PERSISTENT)
                    .setMessageId(id)
                    .build();
            publish(EXCHANGE, s(event, "event_type"), message, id + ":" + attempt);
            db.sentEvent(id, attempt);
          } catch (Exception e) {
            String reason =
                e.getClass().getSimpleName() + ": " + Objects.toString(e.getMessage(), "");
            db.failedEvent(id, attempt, reason.substring(0, Math.min(480, reason.length())));
            log.warn("event_id={} publish deferred: {}", id, e.getClass().getSimpleName());
          }
        }
      } catch (Exception e) {
        log.warn("Outbox scan deferred: {}", e.getClass().getSimpleName());
      }
    }

    private void publish(String exchange, String routing, Message message, String id)
        throws Exception {
      var correlation = new CorrelationData(id);
      rabbit.send(exchange, routing, message, correlation);
      var confirmation = correlation.getFuture().get(5, TimeUnit.SECONDS);
      if (!confirmation.ack() || correlation.getReturned() != null)
        throw new IllegalStateException("Broker did not confirm routing");
    }

    @RabbitListener(queues = QUEUE)
    public void receive(Message message, Channel channel) throws Exception {
      long tag = message.getMessageProperties().getDeliveryTag();
      try {
        var event = json.read(new String(message.getBody(), StandardCharsets.UTF_8));
        fulfillment.consume(event);
        channel.basicAck(tag, false);
      } catch (Exception e) {
        int attempts =
            ((Number)
                    message.getMessageProperties().getHeaders().getOrDefault("chilema-attempt", 0))
                .intValue();
        if (attempts >= 3 || e instanceof IllegalArgumentException) {
          channel.basicReject(tag, false);
          return;
        }
        var retry =
            MessageBuilder.fromClonedMessage(message)
                .setHeader("chilema-attempt", attempts + 1)
                .setDeliveryMode(MessageDeliveryMode.PERSISTENT)
                .build();
        try {
          publish("", RETRY, retry, id());
          channel.basicAck(tag, false);
        } catch (Exception publishFailure) {
          channel.basicNack(tag, false, true);
          throw publishFailure;
        }
      }
    }

    @Scheduled(fixedDelay = 5000)
    public void maintain() {
      try {
        for (String id : db.expiredOrders())
          try {
            orders.expire(id);
          } catch (Exception e) {
            log.warn("order_id={} expiry retry: {}", id, e.getClass().getSimpleName());
          }
        for (String id : db.dueOrders())
          try {
            fulfillment.advance(id);
          } catch (Exception e) {
            log.warn("order_id={} fulfillment retry: {}", id, e.getClass().getSimpleName());
          }
      } catch (Exception e) {
        log.warn("Maintenance scan deferred: {}", e.getClass().getSimpleName());
      }
    }
  }
}
