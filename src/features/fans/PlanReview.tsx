import { Alert, Collapse, Flex, Tag, Typography } from 'antd';
import { curveLabel, roleLabels, sourceLabel } from './coolingPlan.ts';
import { effectiveProfile } from './editorDraft.ts';
import type { FanProfile, Snapshot } from './model.ts';

export default function PlanReview({
  profiles,
  snapshot,
}: {
  profiles: FanProfile[];
  snapshot: Snapshot;
}) {
  return (
    <section className="plan-review" data-testid="plan-review" aria-label="应用前核对">
      <div className="review-heading">
        <Typography.Title level={4}>核对应用内容</Typography.Title>
        <Tag>尚未应用</Tag>
      </div>
      <Collapse
        defaultActiveKey={profiles
          .filter((profile) => profile.Mode !== 0)
          .map((profile) => profile.Id)}
        items={profiles.map((profile) => {
          const channel = snapshot.Snapshot.Channels.find((c) => c.Id === profile.Id);
          const owned = channel?.Owned;
          const effective = effectiveProfile(profile, channel);
          return {
            key: profile.Id,
            label: profile.Name,
            extra: (
              <Tag color={profile.Mode !== 0 ? 'processing' : owned ? 'warning' : undefined}>
                {profile.Mode !== 0
                  ? '接管并调节'
                  : profile.Excluded
                    ? owned
                      ? '恢复原设置并排除'
                      : '排除'
                    : '保留原设置'}
              </Tag>
            ),
            children: (
              <Flex vertical gap={8}>
                <Typography.Text type="secondary">
                  {roleLabels[profile.Role ?? 'Unknown']} · 通道 {profile.Id}
                </Typography.Text>
                {profile.Mode !== 0 ? (
                  <>
                    <Typography.Text>
                      {profile.Mode === 2 ? `${sourceLabel(profile.Source, snapshot)} · ` : ''}
                      最低输出 {effective.Minimum}%
                      {effective.Minimum !== profile.Minimum
                        ? `（设定 ${profile.Minimum}%）`
                        : null}
                      {profile.Mode === 2
                        ? ` · 升温 ${profile.RiseSeconds ?? 0} 秒 / 降温 ${profile.FallSeconds ?? 0} 秒`
                        : ''}
                    </Typography.Text>
                    <Typography.Text className="curve-summary">
                      {curveLabel(effective)}
                    </Typography.Text>
                    <Typography.Text type="secondary">
                      转速读数：
                      {profile.RpmId
                        ? (snapshot.Snapshot.Sensors.find((sensor) => sensor.Id === profile.RpmId)
                            ?.Name ?? profile.RpmId)
                        : '不显示'}
                    </Typography.Text>
                  </>
                ) : (
                  <Typography.Text type="secondary">
                    {owned
                      ? '停止调节，恢复接管前的设置。'
                      : '保留硬件原设置，仅保存用途和排除状态。'}
                  </Typography.Text>
                )}
              </Flex>
            ),
          };
        })}
      />
      {profiles.some((p) => p.Excluded) && (
        <Alert type="info" showIcon title="已排除的风扇将使用原设置，安静、自动和冷却都将跳过。" />
      )}
    </section>
  );
}
