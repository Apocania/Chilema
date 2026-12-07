package com.chilema;

import static com.chilema.Data.*;

import com.rabbitmq.client.Channel;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.TimeUnit;
import org.springframework.amqp.core.*;
import org.springframework.amqp.rabbit.annotation.RabbitListener;
import org.springframework.amqp.rabbit.connection.CorrelationData;
import org.springframework.amqp.rabbit.core.RabbitTemplate;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.*;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

@Configuration
public class ProfileMessaging {
  static final String QUEUE = "chilema.profile",
      RETRY = "chilema.profile.retry",
      FAILED = "chilema.profile.failed";

  @Bean
  Declarables profileTopology() {
    var exchange = new TopicExchange(Messaging.EXCHANGE, true, false);
    var queue =
        QueueBuilder.durable(QUEUE)
            .deadLetterExchange(Messaging.DEAD)
            .deadLetterRoutingKey("profile.failed")
            .build();
    var retry =
        QueueBuilder.durable(RETRY)
            .ttl(5000)
            .deadLetterExchange(Messaging.EXCHANGE)
            .deadLetterRoutingKey("profile.retry")
            .build();
    var failed = QueueBuilder.durable(FAILED).build();
    return new Declarables(
        exchange,
        queue,
        retry,
        failed,
        BindingBuilder.bind(queue).to(exchange).with("behavior.#"),
        BindingBuilder.bind(queue).to(exchange).with("order.#"),
        BindingBuilder.bind(queue).to(exchange).with("profile.retry"),
        BindingBuilder.bind(failed)
            .to(new DirectExchange(Messaging.DEAD, true, false))
            .with("profile.failed"));
  }

  @Component
  @ConditionalOnProperty(
      name = "chilema.workers-enabled",
      havingValue = "true",
      matchIfMissing = true)
  static class Worker {
    private final ProfileProjectionService profiles;
    private final Json json;
    private final RabbitTemplate rabbit;

    Worker(ProfileProjectionService profiles, Json json, RabbitTemplate rabbit) {
      this.profiles = profiles;
      this.json = json;
      this.rabbit = rabbit;
    }

    @RabbitListener(queues = QUEUE)
    public void receive(Message message, Channel channel) throws Exception {
      long tag = message.getMessageProperties().getDeliveryTag();
      try {
        profiles.consume(json.read(new String(message.getBody(), StandardCharsets.UTF_8)));
        channel.basicAck(tag, false);
      } catch (Exception failure) {
        int attempt =
            ((Number)
                    message.getMessageProperties().getHeaders().getOrDefault("profile-attempt", 0))
                .intValue();
        if (attempt >= 3 || failure instanceof IllegalArgumentException) {
          channel.basicReject(tag, false);
          return;
        }
        var retry =
            MessageBuilder.fromClonedMessage(message)
                .setHeader("profile-attempt", attempt + 1)
                .setDeliveryMode(MessageDeliveryMode.PERSISTENT)
                .build();
        try {
          var confirmation = new CorrelationData(id());
          rabbit.send("", RETRY, retry, confirmation);
          var ack = confirmation.getFuture().get(5, TimeUnit.SECONDS);
          if (!ack.ack() || confirmation.getReturned() != null)
            throw new IllegalStateException("Profile retry not confirmed");
          channel.basicAck(tag, false);
        } catch (Exception unavailable) {
          channel.basicNack(tag, false, true);
          throw unavailable;
        }
      }
    }

    @Scheduled(fixedDelay = 30000)
    public void catchUp() {
      for (long user : profiles.pendingUsers()) {
        try {
          profiles.project(user);
        } catch (org.springframework.dao.DataAccessException unavailable) {
          org.slf4j.LoggerFactory.getLogger(Worker.class)
              .info("profile projection deferred user={}", user);
        }
      }
    }
  }
}
