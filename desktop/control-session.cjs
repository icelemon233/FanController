// Keep reconnection separate from starting a new control session. The saved token
// changes on every successful commit and is absent after a release or failed save.
function createControlSession() {
  let active;
  function observe(frame, waiting = false) {
    if (!frame?.SessionId) return;
    if (
      (waiting && frame.HasLastPlan) ||
      frame.Channels.some((channel) => channel.Owned && channel.ActiveProfile)
    ) {
      active = frame.PlanToken ? { session: frame.SessionId, token: frame.PlanToken } : undefined;
    } else if (active?.session === frame.SessionId) {
      active = undefined;
    }
  }

  function resumeAction(snapshot, startup) {
    const frame = snapshot?.Snapshot;
    if (!frame || snapshot.RecoveryPending || frame.Channels.some((channel) => channel.Owned))
      return;
    if (startup) {
      if (!startup.ResumeOnStartup) return;
      if (frame.HasLastPlan === true) return 'resumeLast';
      if (
        frame.HasLastPlan == null &&
        !startup.LastPlanOnly &&
        snapshot.Profiles.some((profile) => profile.Mode !== 0 && !profile.Excluded)
      )
        return 'resumeSaved';
      return;
    }
    if (!active || !frame.SessionId || frame.SessionId === active.session) return;
    const matches = frame.HasLastPlan === true && active.token === frame.PlanToken;
    active = undefined;
    if (matches) return 'resumeLast';
  }

  return {
    observe,
    resumeAction,
    clear() {
      active = undefined;
    },
  };
}

function trayAvailability(client, busy) {
  const snapshot = client?.healthy && !busy ? client.latest : null;
  return {
    preset: Boolean(snapshot?.Recommendations?.some((item) => item.Eligible)),
    release: Boolean(
      snapshot?.RecoveryPending ||
        snapshot?.Snapshot?.Channels.some((item) => item.Owned || item.Error),
    ),
  };
}

module.exports = { createControlSession, trayAvailability };
