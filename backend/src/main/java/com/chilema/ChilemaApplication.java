package com.chilema;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.scheduling.annotation.EnableScheduling;

@SpringBootApplication
@EnableScheduling
public class ChilemaApplication {
  public static void main(String[] args) {
    SpringApplication.run(ChilemaApplication.class, args);
  }
}
