import { useAtomValue } from "@effect/atom-react";
import {
  type EnvironmentId,
  type PeerWakeConfig,
  type PeerWakeInfo,
  AuthEnvironmentMaintainScope,
  sessionGrantsScope,
} from "@t3tools/contracts";
import { sessionPermissionsUnavailableMessage } from "@t3tools/shared/authScopeOptions";
import * as DateTime from "effect/DateTime";
import { AsyncResult } from "effect/reactivity";
import { msg } from "gt-i18n";
import { useState } from "react";
import { useNavigation, useRoute } from "nitro-ui-navigation";
import type { StackNavigationProp } from "nitro-ui-navigation";
import { View } from "nitro-ui-renderer";

import { useMessages } from "../../i18n/messages.ts";
import type { SettingsRoutes } from "../../routes.ts";
import { environmentPresentations } from "../../state/environments.ts";
import { environmentSession } from "../../state/server.ts";
import { GroupedSection } from "../../ui/Grouped.tsx";
import { useTheme } from "../../ui/theme.ts";
import { peerLinkEnvironment } from "../../state/peerLinks.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import {
  wakeSenderAvailable,
  initialWakeConfig,
  wakeLabels,
  wakingLabel,
  wakeFromLabel,
} from "@t3tools/client-runtime/state/peerLinks";
import { ActionRow, FieldRow, ChoiceRow, Note, SettingsPage, ToggleRow } from "./controls.tsx";
import { ProvidersSection, RoutesSection, ServerUpdateSection } from "./EnvironmentSections.tsx";
import { ConnectionEnvironmentRow, setEnvironmentPinned } from "./EnvironmentRows.tsx";

/** apps/mobile's environment detail page: connection, routes, T3 Code updates and providers. */
export function EnvironmentScreen() {
  const theme = useTheme();
  const m = useMessages();
  const navigation = useNavigation<StackNavigationProp<SettingsRoutes>>();
  const { environmentId } = useRoute().params as SettingsRoutes["Environment"];
  const presentation = useAtomValue(environmentPresentations.presentationAtom(environmentId));
  const sessionResult = useAtomValue(environmentSession.sessionStateAtom(environmentId));
  const canWake = useAtomValue(peerLinkEnvironment.wake.permissionAtom(environmentId));
  const [expanded, setExpanded] = useState(false);

  if (presentation === null) {
    return (
      <View layout={{ flex: 1 }} style={{ background: theme.screen }}>
        <SettingsPage>
          <Note>{m(msg("This environment is no longer saved on this device."))}</Note>
        </SettingsPage>
      </View>
    );
  }
  const entry = presentation.entry;
  const connected = entry.enabled && presentation.connection.phase === "connected";
  const outdated = entry.serverUpdateRequired === true;
  const failed = AsyncResult.isFailure(sessionResult);
  const session = AsyncResult.getOrElse(sessionResult, () => null);
  const allowed =
    !failed &&
    connected &&
    session?.authenticated === true &&
    sessionGrantsScope(session, AuthEnvironmentMaintainScope);
  const permissionNotice = outdated
    ? null
    : !connected
      ? m(msg("Connect this environment to manage it."))
      : allowed
        ? null
        : failed || session === null || !session.authenticated
          ? sessionPermissionsUnavailableMessage(
              {
                connected,
                failed,
                rejected: !failed && session?.authenticated === false,
              },
              m,
            )
          : m(msg("This connection does not have permission to manage the environment."));

  return (
    <SettingsPage>
      <GroupedSection title={m(msg("Connection"))}>
        <ConnectionEnvironmentRow
          presentation={presentation}
          expanded={expanded}
          onToggle={() => setExpanded((value) => !value)}
          onRemoved={() => navigation.goBack()}
        />
        <ToggleRow
          title={m(msg({ context: "verb, keep the environment at the top" })`Pin`)}
          description={m(msg("Pinned environments come first in environment pickers."))}
          value={entry.pinned === true}
          onChange={(pinned) => setEnvironmentPinned(environmentId, pinned)}
        />
      </GroupedSection>
      <RoutesSection environmentId={environmentId} />
      {canWake && wakeSenderAvailable(presentation) ? (
        <WakeSection sender={environmentId} name={entry.target.label} />
      ) : null}
      {outdated ? (
        <ServerUpdateSection environmentId={environmentId} connected={connected} outdated />
      ) : null}
      {permissionNotice === null ? null : <Note>{permissionNotice}</Note>}
      {presentation.serverConfig !== null && !outdated ? (
        <ServerUpdateSection environmentId={environmentId} connected={connected} outdated={false} />
      ) : null}
      {presentation.serverConfig !== null && !outdated ? (
        <ProvidersSection environmentId={environmentId} />
      ) : null}
    </SettingsPage>
  );
}

function WakeSection({ sender, name }: { sender: EnvironmentId; name: string }) {
  const reply = useAtomValue(peerLinkEnvironment.wakeInfo({ environmentId: sender, input: {} }));
  if (!AsyncResult.isSuccess(reply)) return null;
  return (
    <>
      {reply.value.settings.map((item) => (
        <WakeControls
          key={item.environmentId}
          sender={sender}
          name={name}
          item={item}
          networks={reply.value.networks}
        />
      ))}
    </>
  );
}

function WakeControls({
  sender,
  name,
  item,
  networks,
}: {
  sender: EnvironmentId;
  name: string;
  item: PeerWakeInfo["settings"][number];
  networks: readonly string[];
}) {
  const m = useMessages();
  const labels = wakeLabels(m);
  const [draft, setDraft] = useState<PeerWakeConfig | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const submit = async (value: PeerWakeConfig | null | "wake") => {
    setBusy(true);
    setStatus(value === "wake" ? wakingLabel(item.label, m) : null);
    const result = await peerLinkEnvironment.action(
      appAtomRegistry,
      sender,
      item.environmentId,
      value,
      m,
    );
    if (result.ok && value !== "wake") setDraft(null);
    setBusy(false);
    setStatus(result.text);
  };
  if (DateTime.isLessThanOrEqualTo(item.expiresAt, DateTime.nowUnsafe())) {
    return (
      <GroupedSection title={item.label}>
        <Note>{m(msg("Expired. Link it again with a new pairing code."))}</Note>
      </GroupedSection>
    );
  }
  return (
    <GroupedSection title={item.label}>
      <ActionRow
        icon="bolt.circle"
        title={labels.title}
        disabled={busy}
        onPress={() => {
          setStatus(null);
          setDraft(draft ? null : initialWakeConfig(item.config, networks));
        }}
      />
      {item.config && !draft ? (
        <ActionRow
          icon="bolt.circle"
          title={labels.now}
          disabled={busy}
          onPress={() => void submit("wake")}
        />
      ) : null}
      {draft ? (
        <View layout={{ gap: 8 }}>
          <Note>{wakeFromLabel(name, m)}</Note>
          <FieldRow
            defaultValue={draft.mac}
            placeholder={labels.mac}
            onChange={(mac) => setDraft({ ...draft, mac })}
          />
          <Note>{labels.network}</Note>
          {networks.map((network) => (
            <ChoiceRow
              key={network}
              title={network}
              selected={draft.network === network}
              onPress={() => setDraft({ ...draft, network })}
            />
          ))}
          {!networks.includes(draft.network) ? <Note>{labels.unavailable}</Note> : null}
          <ToggleRow
            title={labels.selection}
            value={draft.onSelection}
            onChange={(onSelection) => setDraft({ ...draft, onSelection })}
          />
          <ToggleRow
            title={labels.delegation}
            disabled={item.readOnly}
            value={draft.onDelegation}
            onChange={(onDelegation) => setDraft({ ...draft, onDelegation })}
          />
          <ActionRow
            icon="checkmark"
            title={labels.save}
            disabled={busy || !draft.mac.trim() || !networks.includes(draft.network)}
            onPress={() => void submit(draft)}
          />
          {item.config ? (
            <ActionRow
              icon="xmark"
              title={labels.clear}
              disabled={busy}
              onPress={() => void submit(null)}
            />
          ) : null}
        </View>
      ) : null}
      {status ? <Note>{status}</Note> : null}
    </GroupedSection>
  );
}
