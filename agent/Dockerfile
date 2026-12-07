FROM python:3.13-slim
WORKDIR /app
COPY agent/requirements.lock .
RUN pip install --no-cache-dir -r requirements.lock
COPY agent/chilema_agent ./chilema_agent
COPY contracts/agent-tools.schema.json ./contracts/agent-tools.schema.json
ENV AGENT_TOOL_CONTRACT=/app/contracts/agent-tools.schema.json
EXPOSE 18100
CMD ["uvicorn", "chilema_agent.app:app", "--host", "0.0.0.0", "--port", "18100", "--no-access-log", "--workers", "1"]
