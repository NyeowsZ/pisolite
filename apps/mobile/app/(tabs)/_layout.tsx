import React, { useCallback, useEffect, useState } from "react";
import { AppState, View } from "react-native";
import { Tabs, useRouter, type Href } from "expo-router";
import { useQueryClient } from "@tanstack/react-query";
import { BottomNav, type OwnerNavTab } from "../../components/layout/BottomNav";
import { OwnerActionsSheet } from "../../components/modals/OwnerActionsSheet";
import { useAuth } from "../../lib/auth-context";
import { offlineGrantQueue } from "../../lib/offline-store";
import { ownerQueryKeys } from "../../lib/query-keys";
import {
  toggleMockPreview,
  useMockPreviewEnabled,
} from "../../lib/mock-preview-store";
import {
  closeOwnerMenu,
  useOwnerMenuOpen,
} from "../../lib/owner-menu-store";
import { useOwnerRealtime } from "../../lib/use-owner-realtime";

function routeNameToTab(routeName: string): OwnerNavTab {
  if (routeName === "sales") return "sales";
  if (routeName === "customers") return "customers";
  return "home";
}

function tabToHref(tab: OwnerNavTab): Href {
  if (tab === "sales") return "/sales" as Href;
  if (tab === "customers") return "/customers" as Href;
  return "/" as Href;
}

export default function OwnerTabsLayout() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { status, token, logout } = useAuth();
  const isAuthenticated = status === "authenticated";

  const menuOpen = useOwnerMenuOpen();
  const [pendingGrantsCount, setPendingGrantsCount] = useState(0);
  const mockPreviewEnabled = useMockPreviewEnabled();

  const realtime = useOwnerRealtime({
    isAuthenticated,
    authToken: token,
    onUnauthorized: () => {
      void logout();
    },
  });

  const refreshPendingGrants = useCallback(async () => {
    const entries = await offlineGrantQueue.listUnsynced();
    setPendingGrantsCount(entries.length);
  }, []);

  useEffect(() => {
    if (!isAuthenticated) return;
    void refreshPendingGrants();
    const sub = AppState.addEventListener("change", (nextState) => {
      if (nextState === "active") {
        void refreshPendingGrants();
      }
    });
    return () => sub.remove();
  }, [isAuthenticated, refreshPendingGrants]);

  const handleGlobalRefresh = useCallback(() => {
    void Promise.all([
      queryClient.invalidateQueries({ queryKey: ownerQueryKeys.all }),
      refreshPendingGrants(),
    ]);
  }, [queryClient, refreshPendingGrants]);

  return (
    <View className="flex-1 bg-background">
      <Tabs
        screenOptions={{
          headerShown: false,
        }}
        tabBar={({ state }) => {
          const currentRoute = state.routes[state.index]?.name ?? "index";
          const activeTab = routeNameToTab(currentRoute);

          return (
            <BottomNav
              activeTab={activeTab}
              fabBadgeCount={pendingGrantsCount}
              onSelectTab={(tab) => {
                if (activeTab !== tab) {
                  router.navigate(tabToHref(tab));
                }
              }}
              onAddPc={() => router.push("/add-pc" as Href)}
              onOpenOfflineCodes={() => router.push("/offline" as Href)}
              onNewMember={() => router.navigate("/customers" as Href)}
            />
          );
        }}
      >
        <Tabs.Screen name="index" options={{ title: "PCs" }} />
        <Tabs.Screen name="sales" options={{ title: "Sales" }} />
        <Tabs.Screen name="customers" options={{ title: "Members" }} />
      </Tabs>

      <OwnerActionsSheet
        visible={menuOpen}
        isRealtimeLive={realtime.isRealtimeSubscribed}
        mockPreviewEnabled={mockPreviewEnabled}
        onClose={closeOwnerMenu}
        onOpenSettings={() => router.push("/settings" as Href)}
        onRefresh={handleGlobalRefresh}
        onReconnectRealtime={() => realtime.reconnect()}
        onToggleMockPreview={toggleMockPreview}
        onSignOut={() => void logout()}
      />
    </View>
  );
}
