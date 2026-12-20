import { useGT, useMessages, plural, part } from "gt-react-native";
import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { offersLinkedEnvironments } from "@t3tools/client-runtime/link-request";
import {
  peerLinkHealth,
  initialWakeConfig,
  wakeLabels,
  wakingLabel,
  wakeFromLabel,
} from "@t3tools/client-runtime/state/peerLinks";
import { useFocusEffect } from "@react-navigation/native";
import {
  AuthAccessReadScope,
  type EnvironmentId,
  type PeerWakeConfig,
  type PeerWakeInfo,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { useCallback, useContext, useState } from "react";
import { AppState, View } from "react-native";

import { Button } from "../../components/ui/Button";
import { ThemedSwitch } from "../../components/ui/ThemedSwitch";
import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import { useEnvironmentServerConfig } from "../../state/entities";
import { peerLinkEnvironment } from "../../state/peerLinks";
import { useEnvironmentQuery } from "../../state/query";
import { useEnvironmentScope } from "../../state/session";
import { SettingsSection } from "../settings/components/SettingsSection";

export function LinkedEnvironmentsSection(props: {
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
}) {
  const gt = useGT();
  const config = useEnvironmentServerConfig(props.environmentId);
  const canRead = useEnvironmentScope(props.environmentId, AuthAccessReadScope);
  const supported = canRead && offersLinkedEnvironments(config);
  const listAtom = supported
    ? peerLinkEnvironment.list({ environmentId: props.environmentId, input: {} })
    : null;
  const links = useEnvironmentQuery(listAtom);
  const canWake = useAtomValue(peerLinkEnvironment.wake.permissionAtom(props.environmentId));
  const wakeAtom =
    supported && canWake && config?.environment.capabilities.peerWake
      ? peerLinkEnvironment.wakeInfo({ environmentId: props.environmentId, input: {} })
      : null;
  const info = useEnvironmentQuery(wakeAtom);
  const registry = useContext(RegistryContext);
  // Links change outside this client, and the shared list only revalidates when built, so
  // showing the screen and bringing the app back ask again.
  useFocusEffect(
    useCallback(() => {
      if (listAtom === null) return;
      const askAgain = () => {
        if (!registry.get(listAtom).waiting) registry.refresh(listAtom);
        if (wakeAtom && !registry.get(wakeAtom).waiting) registry.refresh(wakeAtom);
      };
      askAgain();
      const subscription = AppState.addEventListener("change", (state) => {
        if (state === "active") askAgain();
      });
      return () => subscription.remove();
    }, [listAtom, wakeAtom, registry]),
  );
  const [nowMs, setNowMs] = useState(Date.now);
  const hasLinks = supported && (links.data?.links.length ?? 0) > 0;
  useFocusEffect(
    useCallback(() => {
      if (!hasLinks) return;
      const updateNow = () => setNowMs(Date.now());
      updateNow();
      const timer = setInterval(updateNow, 60_000);
      const subscription = AppState.addEventListener("change", (state) => {
        if (state === "active") updateNow();
      });
      return () => {
        clearInterval(timer);
        subscription.remove();
      };
    }, [hasLinks]),
  );
  if (!supported || links.error || !links.data || links.data.links.length === 0) return null;
  const now = DateTime.makeUnsafe(nowMs);
  return (
    <View className="mt-5 gap-3">
      <SettingsSection title={gt`Linked from ${{ environment: props.environmentLabel }}`}>
        {links.data.links.map((link) => {
          const health = peerLinkHealth(link, now);
          const status =
            health.kind === "expired"
              ? gt`Expired. Link it again with a new pairing code.`
              : health.kind === "unreachable"
                ? (health.detail ?? gt`Not answering right now.`)
                : health.kind === "failing"
                  ? health.detail
                  : health.expiresInDays !== null
                    ? gt`${plural(
                        { count: health.expiresInDays },
                        {
                          one: part`Expires in ${{ count: health.expiresInDays }} day`,
                          other: part`Expires in ${{ count: health.expiresInDays }} days`,
                        },
                      )}`
                    : gt`Reachable`;
          return (
            <View key={link.environmentId} className="gap-0.5 p-4">
              <Text className="text-base font-t3-bold text-foreground">{link.label}</Text>
              <Text
                className={
                  health.kind === "reachable" && health.expiresInDays === null
                    ? "text-xs text-foreground-muted"
                    : "text-xs text-danger-foreground"
                }
                numberOfLines={2}
              >
                {status}
              </Text>
              {info.data && health.kind !== "expired" ? (
                <WakeControls
                  sender={props.environmentId}
                  name={props.environmentLabel}
                  target={link.environmentId}
                  info={info.data}
                />
              ) : null}
            </View>
          );
        })}
      </SettingsSection>
    </View>
  );
}

function WakeControls({
  sender,
  target,
  name,
  info,
}: {
  sender: EnvironmentId;
  target: EnvironmentId;
  name: string;
  info: PeerWakeInfo;
}) {
  const m = useMessages();
  const labels = wakeLabels(m);
  const registry = useContext(RegistryContext);
  const [draft, setDraft] = useState<PeerWakeConfig | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const item = info.settings.find((setting) => setting.environmentId === target);
  if (!item) return null;
  const submit = async (value: PeerWakeConfig | null | "wake") => {
    setBusy(true);
    setStatus(value === "wake" ? wakingLabel(item.label, m) : null);
    const result = await peerLinkEnvironment.action(registry, sender, target, value, m);
    if (result.ok && value !== "wake") setDraft(null);
    setBusy(false);
    setStatus(result.text);
  };
  return (
    <View className="mt-2 gap-3">
      <View className="flex-row flex-wrap gap-2">
        <Button
          size="compact"
          disabled={busy}
          label={labels.title}
          onPress={() => {
            setStatus(null);
            setDraft(draft ? null : initialWakeConfig(item.config, info.networks));
          }}
        />
        {item.config && !draft ? (
          <Button
            size="compact"
            disabled={busy}
            label={labels.now}
            onPress={() => void submit("wake")}
          />
        ) : null}
      </View>
      {draft ? (
        <View className="gap-3">
          <Text className="text-sm text-foreground-muted">{wakeFromLabel(name, m)}</Text>
          <AppTextInput
            value={draft.mac}
            placeholder={labels.mac}
            accessibilityLabel={labels.mac}
            autoCapitalize="none"
            autoCorrect={false}
            onChangeText={(mac) => setDraft({ ...draft, mac })}
          />
          <Text className="text-sm text-foreground">{labels.network}</Text>
          {info.networks.map((network) => (
            <Button
              key={network}
              label={network}
              size="compact"
              tone={draft.network === network ? "primary" : "secondary"}
              onPress={() => setDraft({ ...draft, network })}
            />
          ))}
          {!info.networks.includes(draft.network) ? <Text>{labels.unavailable}</Text> : null}
          <View className="flex-row items-center gap-2">
            <Text className="flex-1 text-foreground">{labels.selection}</Text>
            <ThemedSwitch
              accessibilityLabel={labels.selection}
              value={draft.onSelection}
              onValueChange={(onSelection) => setDraft({ ...draft, onSelection })}
            />
          </View>
          <View className="flex-row items-center gap-2">
            <Text className="flex-1 text-foreground">{labels.delegation}</Text>
            <ThemedSwitch
              accessibilityLabel={labels.delegation}
              disabled={item.readOnly}
              value={draft.onDelegation}
              onValueChange={(onDelegation) => setDraft({ ...draft, onDelegation })}
            />
          </View>
          <Button
            label={labels.save}
            tone="primary"
            disabled={busy || !draft.mac.trim() || !info.networks.includes(draft.network)}
            onPress={() => void submit(draft)}
          />
          {item.config ? (
            <Button
              label={labels.clear}
              tone="text"
              disabled={busy}
              onPress={() => void submit(null)}
            />
          ) : null}
        </View>
      ) : null}
      {status ? <Text className="text-sm text-foreground-muted">{status}</Text> : null}
    </View>
  );
}
