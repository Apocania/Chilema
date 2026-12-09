import { Switch } from "@/components/ui/Switch";
import { FoodImage } from "@/components/common/FoodImage";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Brain,
  Leaf,
  LoaderCircle,
  SlidersHorizontal,
  Trash2,
} from "lucide-react";
import { api, money, timestamp } from "@/lib/api";
import type { Store, User } from "@/types";
import "@/styles/profile.css";

type Feature = {
  id: string;
  key: string;
  value: string;
  scene: string;
  source: string;
  evidenceCount: number;
  observedAt: string;
  evidence: { type: string; id: string; at: string }[];
};
type Profile = {
  revision: number;
  learningEnabled: boolean;
  personalizationEnabled: boolean;
  dataOrigin: string;
  updatedAt: string | null;
  features: Feature[];
  suppressed: {
    scope: string;
    feature_key: string;
    feature_value: string;
    scene: string;
  }[];
};
type Candidate = {
  skuId: number;
  name: string;
  storeName: string;
  estimatedTotal: number;
  estimateNote: string;
  reasons: {
    key: string;
    value: string;
    evidenceCount: number;
    source: string;
  }[];
};
type Memory = {
  id: string;
  kind: string;
  summary: string;
  sourceType: string;
  sourceId: string;
  observedAt: string;
};
const labels: Record<string, string> = {
  CATEGORY: "餐品类目",
  STORE: "常选店铺",
  SPICE_MAX: "辣度偏好（供助手参考）",
  SPICE: "常选口味",
  PRICE_MAX: "常用餐费偏好",
  PRICE_BAND: "常选价格",
  EXCLUDE_INGREDIENT: "排除食材",
};
const scenes: Record<string, string> = {
  ALL: "所有餐段",
  BREAKFAST: "早餐",
  LUNCH: "午餐",
  DINNER: "晚餐",
  LATE_NIGHT: "夜宵",
};
const spice = ["不辣", "微辣", "中辣", "重辣"];

export default function ProfilePanel({
  user,
  onOrder,
}: {
  user: User;
  onOrder: (id: string) => void;
}) {
  const qc = useQueryClient();
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [key, setKey] = useState("CATEGORY");
  const [value, setValue] = useState("轻食");
  const [scene, setScene] = useState("ALL");
  const [preview, setPreview] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const profile = useQuery({
    queryKey: ["profile", user.id],
    queryFn: () => api<Profile>("/me/profile"),
  });
  const stores = useQuery({
    queryKey: ["stores"],
    queryFn: () => api<Store[]>("/stores"),
  });
  const memories = useQuery({
    queryKey: ["memories", user.id],
    queryFn: () => api<Memory[]>("/me/memories"),
  });
  const recommendations = useQuery({
    queryKey: ["recommendations", user.id],
    queryFn: () =>
      api<{
        candidates: Candidate[];
        coldStart: boolean;
        profileRevision: number;
      }>("/recommendations"),
    enabled: preview,
  });
  function display(feature: { key: string; value: string }) {
    if (feature.key === "STORE")
      return (
        stores.data?.find((s) => String(s.id) === feature.value)?.name ??
        "历史店铺"
      );
    if (["SPICE_MAX", "SPICE"].includes(feature.key))
      return spice[Number(feature.value)] ?? feature.value;
    if (feature.key === "PRICE_MAX") return money(Number(feature.value));
    if (feature.key === "PRICE_BAND")
      return (
        (
          {
            BUDGET: "20 元及以内",
            STANDARD: "20–30 元",
            PREMIUM: "30 元以上",
          } as Record<string, string>
        )[feature.value] ?? feature.value
      );
    return feature.value;
  }
  async function change(action: () => Promise<unknown>, message: string) {
    if (busy) return;
    setBusy(true);
    setNotice("");
    try {
      await action();
      await qc.invalidateQueries({ queryKey: ["profile", user.id] });
      await qc.invalidateQueries({ queryKey: ["memories", user.id] });
      await qc.invalidateQueries({ queryKey: ["recommendations", user.id] });
      await qc.invalidateQueries({ queryKey: ["agent-conversation", user.id] });
      setNotice(message);
    } catch (error) {
      await profile.refetch();
      setNotice(
        error instanceof Error
          ? error.message
          : "操作暂未完成，请核对最新偏好后重试",
      );
    } finally {
      setBusy(false);
    }
  }
  function patch(data: Record<string, unknown>, message: string) {
    return change(
      () =>
        api("/me/profile", {
          method: "PATCH",
          body: JSON.stringify({ revision: profile.data!.revision, ...data }),
        }),
      message,
    );
  }
  const categories = [
    ...new Set(
      stores.data?.map((s) => s.category) ?? ["家常菜", "轻食", "面食", "饮品"],
    ),
  ];
  if (profile.isPending)
    return (
      <section className="food-profile profile-loading">
        <LoaderCircle className="spin" />
        正在读取你的偏好
      </section>
    );
  if (!profile.data)
    return (
      <section className="food-profile">
        <p role="alert">{profile.error?.message ?? "偏好暂时无法读取"}</p>
        <button onClick={() => void profile.refetch()}>重新读取</button>
      </section>
    );
  const p = profile.data;
  return (
    <section className="food-profile">
      <header className="profile-heading">
        <div>
          <span className="eyebrow">YOUR TASTE, YOUR CHOICE</span>
          <h1>
            <Leaf size={30} />
            我的口味偏好
          </h1>
          <p>推荐可以懂你，也始终由你决定。这里的长期偏好会自动保留。</p>
        </div>
        <Brain size={48} />
      </header>
      {notice && (
        <p className="profile-notice" role="status">
          {notice}
        </p>
      )}
      {p.dataOrigin === "TEST" && (
        <p className="profile-notice">
          当前展示独立验收画像，不影响日常用户数据。
        </p>
      )}
      <div className="profile-settings">
        <label>
          <Switch
            checked={p.personalizationEnabled}
            disabled={busy}
            onCheckedChange={(checked) =>
              void patch({ personalizationEnabled: checked }, "推荐设置已更新")
            }
          />
          开启个性化推荐
          <span>关闭后按当前要求推荐，已确认的排除食材仍会校验。</span>
        </label>
        <label>
          <Switch
            checked={p.learningEnabled}
            disabled={busy}
            onCheckedChange={(checked) =>
              void patch(
                { learningEnabled: checked },
                checked ? "已开启自动记录新口味" : "已暂停自动记录口味",
              )
            }
          />
          根据点餐记录自动记录口味
          <span>只统计有效浏览、人工加购和确认付款；恢复时从新行为开始。</span>
        </label>
      </div>
      <div className="profile-grid">
        <section className="profile-box">
          <h2>
            <SlidersHorizontal size={19} />
            设置明确偏好
          </h2>
          <p>只对今天有要求时，直接告诉选餐助手即可，无需存为长期偏好。</p>
          <form
            className="profile-form"
            onSubmit={(e) => {
              e.preventDefault();
              void patch(
                { feature: { key, value, scene } },
                "长期偏好已保存，助手选餐会参考；已有方案请重新核对",
              );
            }}
          >
            <label>
              偏好类型
              <select
                value={key}
                onChange={(e) => {
                  setKey(e.target.value);
                  setValue(
                    (
                      {
                        CATEGORY: categories[0] ?? "轻食",
                        STORE: String(stores.data?.[0]?.id ?? 1),
                        SPICE_MAX: "0",
                        PRICE_MAX: "3000",
                        EXCLUDE_INGREDIENT: "香菜",
                      } as Record<string, string>
                    )[e.target.value],
                  );
                }}
              >
                {[
                  "CATEGORY",
                  "STORE",
                  "SPICE_MAX",
                  "PRICE_MAX",
                  "EXCLUDE_INGREDIENT",
                ].map((x) => (
                  <option key={x} value={x}>
                    {labels[x]}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {key === "PRICE_MAX" ? "通常希望的餐费（元）" : "偏好内容"}
              {key === "CATEGORY" ? (
                <select
                  value={value}
                  onChange={(e) => setValue(e.target.value)}
                >
                  {categories.map((x) => (
                    <option key={x}>{x}</option>
                  ))}
                </select>
              ) : key === "STORE" ? (
                <select
                  value={value}
                  onChange={(e) => setValue(e.target.value)}
                >
                  {stores.data?.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              ) : key === "SPICE_MAX" ? (
                <select
                  value={value}
                  onChange={(e) => setValue(e.target.value)}
                >
                  {spice.map((x, i) => (
                    <option key={x} value={i}>
                      {x}
                    </option>
                  ))}
                </select>
              ) : key === "PRICE_MAX" ? (
                <input
                  type="number"
                  min="1"
                  max="100000"
                  step="0.01"
                  value={Number(value) / 100}
                  onChange={(e) =>
                    setValue(String(Math.round(Number(e.target.value) * 100)))
                  }
                  required
                />
              ) : (
                <input
                  value={value}
                  onChange={(e) => setValue(e.target.value.trim())}
                  maxLength={40}
                  placeholder="例如：香菜"
                  required
                />
              )}
            </label>
            <label>
              适用餐段
              <select value={scene} onChange={(e) => setScene(e.target.value)}>
                {Object.entries(scenes).map(([v, name]) => (
                  <option key={v} value={v}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
            <button type="submit" className="button-primary" disabled={busy}>
              保存长期偏好
            </button>
          </form>
        </section>
        <section className="profile-box">
          <h2>推荐参考了什么</h2>
          <p>你确认的偏好优先于统计推断。本次明确要求优先于软偏好。</p>
          {!p.features.length ? (
            <div className="profile-empty">
              还没有形成偏好。可以先选餐，或在左侧明确设置。
            </div>
          ) : (
            <ul className="profile-features">
              {p.features.map((feature) => (
                <li key={feature.id}>
                  <div>
                    <strong>
                      {labels[feature.key] ?? "餐食偏好"} · {display(feature)}
                    </strong>
                    <span>
                      {scenes[feature.scene]} ·{" "}
                      {feature.source === "EXPLICIT"
                        ? "你确认的偏好"
                        : `来自 ${feature.evidenceCount} 条有效依据`}
                    </span>
                    <small>{timestamp(feature.observedAt)}</small>
                    {feature.evidence.some((x) => x.type === "ORDER") && (
                      <button
                        className="profile-link"
                        onClick={() =>
                          onOrder(
                            feature.evidence.find((x) => x.type === "ORDER")!
                              .id,
                          )
                        }
                      >
                        查看来源订单
                      </button>
                    )}
                  </div>
                  <button
                    disabled={busy}
                    aria-label={`忘记${display(feature)}偏好`}
                    onClick={() =>
                      void change(
                        () =>
                          api(
                            `/me/profile/features/${feature.id}?revision=${p.revision}`,
                            { method: "DELETE" },
                          ),
                        "已忘记该偏好，旧行为不会重新生成它",
                      )
                    }
                  >
                    忘记
                  </button>
                </li>
              ))}
            </ul>
          )}
          <small>
            统计更新：{p.updatedAt ? timestamp(p.updatedAt) : "尚无有效统计"}
            。退款与取消会影响对应依据。
          </small>
        </section>
      </div>
      {p.suppressed.filter((x) => x.scope === "FEATURE").length > 0 && (
        <section className="profile-box">
          <h2>已忘记的偏好</h2>
          <p>只有你重新允许，才会从新行为学习这些内容。</p>
          <div className="profile-suppressed">
            {p.suppressed
              .filter((x) => x.scope === "FEATURE")
              .map((x) => (
                <span key={x.feature_key + x.feature_value + x.scene}>
                  {labels[x.feature_key] ?? "偏好"} ·{" "}
                  {display({ key: x.feature_key, value: x.feature_value })}
                  <button
                    disabled={busy}
                    onClick={() =>
                      void change(
                        () =>
                          api("/me/profile/relearn", {
                            method: "POST",
                            body: JSON.stringify({
                              revision: p.revision,
                              key: x.feature_key,
                              value: x.feature_value,
                              scene: x.scene,
                            }),
                          }),
                        "已允许从新的有效行为重新学习",
                      )
                    }
                  >
                    允许重新学习
                  </button>
                </span>
              ))}
          </div>
        </section>
      )}
      <section className="profile-box">
        <h2>
          <Brain size={19} />
          历史口味与选餐记录
        </h2>
        <p>
          只保存有来源的偏好与选餐经历。历史价格不作为下一次报价。删除偏好会同步更新推荐参考；删除一条选餐记录会保留订单。
        </p>
        {memories.isPending ? (
          <p>正在读取历史记录…</p>
        ) : memories.error ? (
          <p role="alert">{memories.error.message}</p>
        ) : !memories.data?.length ? (
          <div className="profile-empty">
            暂无历史记录，点餐或设置偏好后会展示在这里。
          </div>
        ) : (
          <ul className="profile-features">
            {memories.data.map((memory) => (
              <li key={memory.id}>
                <div>
                  <strong>{memory.summary}</strong>
                  <span>
                    {memory.kind === "PREFERENCE"
                      ? "偏好摘要"
                      : "已确认的选餐经历"}{" "}
                    · {timestamp(memory.observedAt)}
                  </span>
                  {memory.sourceType === "ORDER" && (
                    <button
                      className="profile-link"
                      onClick={() => onOrder(memory.sourceId)}
                    >
                      查看来源订单
                    </button>
                  )}
                </div>
                <button
                  disabled={busy}
                  onClick={() =>
                    void change(
                      () =>
                        api(
                          `/me/memories/${memory.id}?revision=${p.revision}`,
                          { method: "DELETE" },
                        ),
                      "已删除这条记录，历史订单不会重新生成它",
                    )
                  }
                >
                  忘记
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="profile-box">
        <div className="profile-box-title">
          <div>
            <h2>看看当前推荐</h2>
            <p>根据你的口味偏好与当前在售菜品实时筛选。</p>
          </div>
          <button
            disabled={recommendations.isFetching}
            onClick={() => {
              if (preview) void recommendations.refetch();
              else setPreview(true);
            }}
          >
            {recommendations.isFetching ? "正在比较…" : "查看推荐"}
          </button>
        </div>
        {recommendations.error && (
          <p role="alert">{recommendations.error.message}</p>
        )}
        {recommendations.data &&
          recommendations.data.profileRevision !== p.revision && (
            <p>偏好已变化，请重新查看推荐。</p>
          )}
        {recommendations.data &&
          recommendations.data.profileRevision === p.revision && (
            <>
              <p>
                {recommendations.data.coldStart
                  ? "当前采用中性排序和你的明确条件。"
                  : "当前推荐已参考你的有效偏好。"}
              </p>
              <ol className="profile-recommendations">
                {recommendations.data.candidates.map((item) => (
                  <li key={item.skuId}>
                    <FoodImage name={item.name} />
                    <strong>{item.name}</strong>
                    <span>{item.storeName}</span>
                    <b>{money(item.estimatedTotal)}</b>
                    <small>{item.estimateNote}</small>
                    {item.reasons.map((r) => (
                      <span className="profile-reason" key={r.key + r.value}>
                        {r.source === "EXPLICIT" ? "你设置了" : "有效行为显示"}
                        {display(r)}偏好
                      </span>
                    ))}
                  </li>
                ))}
              </ol>
            </>
          )}
      </section>
      <section className="profile-reset">
        <div>
          <h2>重置口味偏好</h2>
          <p>清空已保存的偏好与记录并关闭自动记录；订单、钱包和聊天记录不受影响。</p>
        </div>
        {confirmReset ? (
          <div>
            <p>确认清空已保存的口味偏好与记录，并关闭自动记录？</p>
            <button
              disabled={busy}
              onClick={() =>
                void change(async () => {
                  await api("/me/profile/reset", {
                    method: "POST",
                    body: JSON.stringify({ revision: p.revision }),
                  });
                  setConfirmReset(false);
                }, "已清空偏好并暂停自动记录")
              }
            >
              确认清空
            </button>
            <button onClick={() => setConfirmReset(false)}>保留</button>
          </div>
        ) : (
          <button disabled={busy} onClick={() => setConfirmReset(true)}>
            <Trash2 size={16} />
            重置口味偏好
          </button>
        )}
      </section>
    </section>
  );
}
