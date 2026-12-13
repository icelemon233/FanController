import { Button, Empty, Space, Typography } from 'antd';
import { Check, Eye } from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';
import { type DraftGuard, useDraftClose } from '../../components/useDraftClose.ts';
import { type PlanEntry, planError, quietProfile } from './coolingPlan.ts';
import {
  type ConfigurationRequest,
  currentPlan,
  updatePlanEdits,
  prepareSingleProfile,
  planChanges,
  sameFanProfile,
  singleFanDraft,
  singleFanError,
} from './editorDraft.ts';
import FanChannelList from './FanChannelList.tsx';
import { useFanControl } from './FanControlProvider.tsx';
import FanProfileEditor from './FanProfileEditor.tsx';
import type { FanProfile, FanRole, Snapshot } from './model.ts';
import PlanReview from './PlanReview.tsx';

type SessionProps = {
  snapshot: Snapshot;
  busy: boolean;
  connected: boolean;
  onClose: () => void;
  registerGuard: (guard: DraftGuard | null) => void;
};

function useAppliedFocus() {
  const editor = useRef<HTMLDivElement>(null);
  const [revision, setRevision] = useState(0);
  useLayoutEffect(() => {
    if (revision !== 0) editor.current?.querySelector('h2')?.focus({ preventScroll: true });
  }, [revision]);
  return { editor, applied: () => setRevision((value) => value + 1) };
}

function SingleSession({
  snapshot,
  channelId,
  busy,
  connected,
  onClose,
  registerGuard,
  onSelect,
  onApply,
}: SessionProps & {
  channelId: string;
  onSelect: (id: string) => void;
  onApply: (profile: FanProfile) => Promise<boolean>;
}) {
  const channel = snapshot.Snapshot.Channels.find((item) => item.Id === channelId);
  const focus = useAppliedFocus();
  const current = channel ? singleFanDraft(channel, snapshot) : null;
  const [edit, setEdit] = useState<FanProfile | null>(null);
  const draft = edit ?? current;
  const setDraft = (profile: FanProfile) =>
    setEdit(current && sameFanProfile(profile, current) ? null : profile);
  const guard = useDraftClose(Boolean(edit), busy, onClose, registerGuard);
  const error = draft ? singleFanError(draft, snapshot) : '这组风扇已不可用';
  const saved = channel && snapshot.Profiles.find((p) => p.Id === channel.Id);
  const savedDraft = saved && channel ? singleFanDraft(channel, snapshot, 'saved') : null;
  const unchanged = Boolean(
    current &&
      draft &&
      ((channel?.Owned && channel.ActiveProfile) ||
        (!channel?.Owned && current.Mode === 0 && saved)) &&
      sameFanProfile(draft, current),
  );
  const patch = (value: Partial<FanProfile>) => {
    if (draft) setDraft({ ...draft, ...value });
  };
  const apply = async () => {
    if (!draft || error || busy || !connected || unchanged) return;
    if (await onApply(prepareSingleProfile(draft))) {
      setEdit(null);
      focus.applied();
    }
  };
  return (
    <>
      <div className="configuration-workspace">
        <FanChannelList
          snapshot={snapshot}
          selectedId={channelId}
          busy={busy}
          connected={connected}
          onSelect={(id) => {
            if (id !== channelId) guard.requestLeave(() => onSelect(id));
          }}
        />
        <div className="configuration-editor" ref={focus.editor}>
          {draft && channel ? (
            <FanProfileEditor
              draft={draft}
              channel={channel}
              snapshot={snapshot}
              busy={busy}
              connected={connected}
              scope="single"
              onPatch={patch}
              onRole={(Role) =>
                patch({
                  Role,
                  Source: quietProfile(channel, snapshot, Role).Source,
                  ...(Role === 'Unknown' || Role === 'Pump' ? { Mode: 0 as const } : {}),
                })
              }
              onUseQuiet={() =>
                patch({
                  ...quietProfile(channel, snapshot, draft.Role ?? 'Unknown'),
                  Name: draft.Name,
                  Minimum: draft.Minimum,
                  RpmId: draft.RpmId,
                  Excluded: draft.Excluded,
                })
              }
            />
          ) : (
            <Empty description="这组风扇已不可用，可选择其他风扇" />
          )}
        </div>
      </div>
      <div className="configuration-footer">
        <div className="configuration-feedback" role="status">
          <Typography.Text type={error || !connected ? 'warning' : 'secondary'}>
            {!connected
              ? '读数已暂停，恢复连接后才能应用'
              : error ||
                (guard.dirty
                  ? '修改尚未应用 · 仅影响当前风扇'
                  : unchanged
                    ? channel?.Owned
                      ? '当前设置已生效'
                      : draft?.Excluded
                        ? '已排除'
                        : '使用原设置'
                    : savedDraft
                      ? '已保存 · 尚未应用'
                      : '仅应用当前风扇的设置')}
          </Typography.Text>
        </div>
        <Space size={12}>
          {savedDraft && draft && !sameFanProfile(draft, savedDraft) && (
            <Button
              type="text"
              disabled={busy}
              onClick={() => guard.requestLeave(() => setDraft(savedDraft))}
            >
              载入已保存方案
            </Button>
          )}
          {guard.dirty && (
            <Button disabled={busy} onClick={guard.close}>
              取消
            </Button>
          )}
          <Button
            type="primary"
            data-testid="apply-channel"
            icon={<Check aria-hidden="true" />}
            loading={busy}
            disabled={busy || !connected || unchanged || Boolean(error)}
            onClick={apply}
          >
            {draft?.Excluded ? '确认排除' : '应用设置'}
          </Button>
        </Space>
      </div>
    </>
  );
}

function PlanSession({
  snapshot,
  busy,
  connected,
  onClose,
  registerGuard,
  onApply,
}: SessionProps & { onApply: (profiles: FanProfile[]) => Promise<boolean> }) {
  const focus = useAppliedFocus();
  const originals = currentPlan(snapshot);
  const [edits, setEdits] = useState(() => new Map<string, PlanEntry>());
  const entries = originals.map((entry) => edits.get(entry.profile.Id) ?? entry);
  const [selectedId, setSelectedId] = useState(
    () => entries.find((entry) => entry.included)?.profile.Id ?? entries[0]?.profile.Id,
  );
  const [reviewed, setReviewed] = useState<FanProfile[] | null>(null);
  const guard = useDraftClose(edits.size > 0, busy, onClose, registerGuard);
  const changes = planChanges([...edits.values()], snapshot);
  const error = changes.length
    ? planError(
        changes.map((profile) => ({ profile, included: profile.Mode !== 0 })),
        snapshot,
      )
    : null;
  const staleReview = Boolean(
    reviewed &&
      (reviewed.length !== changes.length ||
        reviewed.some((profile, i) => !changes[i] || !sameFanProfile(profile, changes[i]))),
  );
  const selected = entries.find((entry) => entry.profile.Id === selectedId);
  const channel = snapshot.Snapshot.Channels.find((item) => item.Id === selectedId);
  const update = (id: string, change: (entry: PlanEntry) => PlanEntry) => {
    const original = originals.find((entry) => entry.profile.Id === id);
    if (original) setEdits((previous) => updatePlanEdits(previous, original, change));
  };
  const patch = (value: Partial<FanProfile>) => {
    if (selectedId)
      update(selectedId, (entry) => ({ ...entry, profile: { ...entry.profile, ...value } }));
  };
  const changeRole = (Role: FanRole) => {
    if (!channel || !selected) return;
    const profile = {
      ...quietProfile(channel, snapshot, Role),
      Name: selected.profile.Name,
      Minimum: selected.profile.Minimum,
      RpmId: selected.profile.RpmId,
    };
    update(channel.Id, () => ({ profile, included: Role === 'CPU' || Role === 'Case' }));
  };
  const changeInclusion = (id: string, included: boolean) => {
    const device = snapshot.Snapshot.Channels.find((item) => item.Id === id);
    if (!device) return;
    update(id, (entry) => {
      const profile = { ...entry.profile, Excluded: !included };
      if (included && profile.Mode === 0) {
        profile.Mode = 2;
        if (!profile.Source || profile.Points.length < 2) {
          const defaults = quietProfile(device, snapshot, profile.Role ?? 'Unknown');
          if (!profile.Source) profile.Source = defaults.Source;
          if (profile.Points.length < 2) profile.Points = defaults.Points;
        }
      }
      return { included, profile };
    });
  };
  return (
    <>
      {reviewed ? (
        <PlanReview profiles={reviewed} snapshot={snapshot} />
      ) : (
        <div className="configuration-workspace">
          <FanChannelList
            snapshot={snapshot}
            selectedId={selectedId}
            busy={busy}
            connected={connected}
            entries={entries}
            onSelect={setSelectedId}
            onInclude={changeInclusion}
          />
          <div className="configuration-editor" ref={focus.editor}>
            {selected && channel ? (
              <FanProfileEditor
                draft={selected.profile}
                channel={channel}
                snapshot={snapshot}
                busy={busy}
                connected={connected}
                scope="plan"
                included={selected.included}
                onPatch={patch}
                onRole={changeRole}
                onUseQuiet={() =>
                  patch({
                    ...quietProfile(channel, snapshot, selected.profile.Role ?? 'Unknown'),
                    Name: selected.profile.Name,
                    Minimum: selected.profile.Minimum,
                    RpmId: selected.profile.RpmId,
                  })
                }
              />
            ) : (
              <Empty description="选择一组风扇查看参数" />
            )}
          </div>
        </div>
      )}
      <div className="configuration-footer">
        <div className="configuration-feedback" role="status">
          <Typography.Text type={error || !connected ? 'warning' : 'secondary'}>
            {!connected
              ? '读数已暂停，恢复连接后才能应用'
              : staleReview
                ? '通道状态已变，请返回重新核对'
                : error ||
                  (reviewed
                    ? '核对后才会写入硬件'
                    : guard.dirty
                      ? '修改尚未应用'
                      : '编辑期间风扇继续使用当前设置')}
          </Typography.Text>
        </div>
        <Space size={12}>
          {(reviewed || guard.dirty) && (
            <Button disabled={busy} onClick={reviewed ? () => setReviewed(null) : guard.close}>
              {reviewed ? '返回编辑' : '取消'}
            </Button>
          )}
          <Button
            type="primary"
            data-testid={reviewed ? 'apply-plan' : 'review-plan'}
            icon={reviewed ? <Check aria-hidden="true" /> : <Eye aria-hidden="true" />}
            loading={busy}
            disabled={busy || !connected || Boolean(error) || staleReview || !changes.length}
            onClick={async () => {
              if (reviewed) {
                if (await onApply(reviewed)) {
                  setEdits(new Map());
                  setReviewed(null);
                  focus.applied();
                }
              } else setReviewed(changes);
            }}
          >
            {reviewed ? '应用方案' : '预览变更'}
          </Button>
        </Space>
      </div>
    </>
  );
}

export default function FanConfiguration({
  request,
  onClose,
  registerGuard,
}: {
  request: ConfigurationRequest;
  onClose: () => void;
  registerGuard: (guard: DraftGuard | null) => void;
}) {
  const { state, controller } = useFanControl();
  const snapshot = state.snapshot;
  const [selectedId, setSelectedId] = useState(() =>
    request.kind === 'single'
      ? (request.channelId ?? snapshot?.Snapshot.Channels[0]?.Id)
      : undefined,
  );
  if (!snapshot) return null;
  const currentId = selectedId ?? snapshot.Snapshot.Channels[0]?.Id;
  const common = {
    snapshot,
    busy: Boolean(state.busy),
    connected: state.connection.kind === 'ready',
    onClose,
    registerGuard,
  };
  return (
    <div className="configuration-page">
      {request.kind === 'plan' ? (
        <PlanSession {...common} onApply={controller.applyPlan} />
      ) : currentId ? (
        <SingleSession
          key={currentId}
          {...common}
          channelId={currentId}
          onSelect={setSelectedId}
          onApply={controller.applyProfile}
        />
      ) : (
        <Empty description="未检测到可配置的风扇" />
      )}
    </div>
  );
}
