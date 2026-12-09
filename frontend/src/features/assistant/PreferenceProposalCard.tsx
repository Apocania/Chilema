import { money } from "@/lib/api";
import { useAssistant } from "./useAssistantSession";
import type { PreferenceProposal } from "./model";
export function PreferenceProposalCard({
  proposal,
}: {
  proposal: PreferenceProposal;
}) {
  const { acting, preferenceAction } = useAssistant();
  const labels: Record<string, string> = {
    CATEGORY: "餐品类目",
    STORE: "常选店铺",
    SPICE_MAX: "默认辣度上限",
    PRICE_MAX: "常用餐费偏好",
    EXCLUDE_INGREDIENT: "排除食材",
  };
  const periods: Record<string, string> = {
    ALL: "后续所有餐段",
    BREAKFAST: "后续早餐",
    LUNCH: "后续午餐",
    DINNER: "后续晚餐",
    LATE_NIGHT: "后续夜宵",
  };
  let value = proposal.value;
  if (proposal.key === "SPICE_MAX")
    value = ["不辣", "微辣", "中辣", "重辣"][Number(value)] ?? value;
  if (proposal.key === "PRICE_MAX") value = money(Number(value));
  const active =
    proposal.status === "PENDING" &&
    Date.parse(proposal.expiresAt) > Date.now();
  return (
    <article
      className="agent-preference-card"
      key={proposal.id}
      data-testid="preference-proposal"
    >
      <span className="eyebrow">由你决定是否长期保存</span>
      <h3>把这个偏好留给以后的推荐？</h3>
      <p>
        {labels[proposal.key] ?? "餐食偏好"}：<strong>{value}</strong>
      </p>
      <p>{periods[proposal.scene] ?? "后续推荐"}使用；不会因此下单或扣款。</p>
      {active ? (
        <div className="agent-card-actions">
          <button
            className="secondary"
            disabled={!!acting}
            onClick={() => void preferenceAction(proposal, false)}
          >
            仅用于本次 / 忽略
          </button>
          <button
            className="primary"
            disabled={!!acting}
            onClick={() => void preferenceAction(proposal, true)}
          >
            {acting === proposal.id ? "正在核实…" : "保存为长期偏好"}
          </button>
        </div>
      ) : (
        <small>
          {(
            {
              CONFIRMED: "已记住这条口味偏好，当前内容可在“我的偏好”中查看。",
              DISMISSED: "已忽略，未保存。",
              STALE: "偏好已变化，此建议不再生效。",
              EXPIRED: "该偏好建议已过期，需要时可以重新告诉助手。",
            } as Record<string, string>
          )[proposal.status] ?? "该偏好建议已过期，需要重新确认。"}
        </small>
      )}
    </article>
  );
}
