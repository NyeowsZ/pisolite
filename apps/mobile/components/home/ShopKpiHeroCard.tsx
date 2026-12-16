import React, { useMemo } from "react";
import { Text, View } from "react-native";
import Svg, {
  Circle,
  Defs,
  Line,
  LinearGradient,
  Path,
  Stop,
} from "react-native-svg";
import { ChevronRightIcon } from "react-native-heroicons/outline";
import { AnimatedPressable } from "../common/AnimatedPressable";
import { CARD_SHADOW } from "../common/cardStyles";
import {
  formatPeso,
  type DashboardKpiSummary,
} from "../../lib/pc-dashboard-utils";

export interface ShopKpiHeroCardProps {
  kpis: DashboardKpiSummary;
  sparklinePoints: ReadonlyArray<number>;
  onPressSales: () => void;
}

const CHART_WIDTH = 260;
const CHART_HEIGHT = 56;
const PAD_X = 4;
const PAD_Y = 6;

function formatHourLabel(hour24: number): string {
  const normalized = ((hour24 % 24) + 24) % 24;
  if (normalized === 0) return "12 AM";
  if (normalized === 12) return "12 PM";
  return normalized < 12 ? `${normalized} AM` : `${normalized - 12} PM`;
}

function buildSparklinePaths(points: ReadonlyArray<number>): {
  linePath: string;
  areaPath: string;
  lastX: number;
  lastY: number;
  maxVal: number;
  hasActivity: boolean;
} {
  const safe = points.length >= 2 ? points : [0, ...points, 0];
  const maxVal = Math.max(...safe, 0);
  const hasActivity = maxVal > 0;
  const usableW = CHART_WIDTH - PAD_X * 2;
  const usableH = CHART_HEIGHT - PAD_Y * 2;
  const stepX = usableW / Math.max(1, safe.length - 1);

  const coords = safe.map((val, idx) => {
    const x = PAD_X + idx * stepX;
    const ratio = hasActivity ? val / maxVal : 0;
    const y = hasActivity
      ? PAD_Y + usableH * (1 - ratio)
      : CHART_HEIGHT - PAD_Y;
    return { x, y };
  });

  const linePath = coords
    .map((pt, i) => `${i === 0 ? "M" : "L"} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`)
    .join(" ");

  const first = coords[0]!;
  const last = coords[coords.length - 1]!;
  const baseY = CHART_HEIGHT - PAD_Y;
  const areaPath = `${linePath} L ${last.x.toFixed(1)} ${baseY} L ${first.x.toFixed(1)} ${baseY} Z`;

  return { linePath, areaPath, lastX: last.x, lastY: last.y, maxVal, hasActivity };
}

export function ShopKpiHeroCard({
  kpis,
  sparklinePoints,
  onPressSales,
}: ShopKpiHeroCardProps) {
  const sparkline = useMemo(
    () => buildSparklinePaths(sparklinePoints),
    [sparklinePoints],
  );

  const timeAxis = useMemo(() => {
    const count = Math.max(2, sparklinePoints.length);
    const endHour = Math.max(5, Math.min(23, new Date().getHours()));
    const startHour = Math.max(0, endHour - (count - 1));
    const midHour = Math.round((startHour + endHour) / 2);
    return {
      start: formatHourLabel(startHour),
      mid: formatHourLabel(midHour),
      end: "Now",
    };
  }, [sparklinePoints.length]);

  const strokeColor = sparkline.hasActivity ? "#7C3AED" : "#D4D4D8";
  const midY = PAD_Y + (CHART_HEIGHT - PAD_Y * 2) / 2;
  const baseY = CHART_HEIGHT - PAD_Y;

  return (
    <View
      className="rounded-card border border-border bg-surface p-4"
      style={CARD_SHADOW as object}
    >
      {/* Tappable Today's Sales + Hourly Sparkline */}
      <AnimatedPressable
        onPress={onPressSales}
        accessibilityRole="button"
        accessibilityLabel="Open sales ledger"
      >
        <View className="flex-row items-start justify-between gap-3">
          <View className="flex-1">
            <Text className="text-xs font-medium text-muted-foreground">
              Today&apos;s Sales
            </Text>
            <Text
              numberOfLines={1}
              className={`mt-1 text-3xl font-bold font-mono tabular-nums tracking-tight ${
                kpis.todayRevenuePesos === 0
                  ? "text-muted-foreground/50"
                  : "text-foreground"
              }`}
            >
              {formatPeso(kpis.todayRevenuePesos)}
            </Text>
          </View>

          <View className="flex-row items-center gap-0.5 pt-0.5">
            <Text className="text-xs font-semibold text-primary">Ledger</Text>
            <ChevronRightIcon size={14} color="#7C3AED" strokeWidth={2.2} />
          </View>
        </View>

        {/* Hourly Sparkline with Y-axis peak/baseline + X-axis time scale */}
        <View className="mt-3">
          <View className="flex-row items-stretch">
            <View className="flex-1">
              <Svg
                width="100%"
                height={CHART_HEIGHT}
                viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`}
                preserveAspectRatio="none"
              >
                <Defs>
                  <LinearGradient id="kpiSparkFill" x1="0" y1="0" x2="0" y2="1">
                    <Stop
                      offset="0%"
                      stopColor="#7C3AED"
                      stopOpacity={sparkline.hasActivity ? 0.16 : 0}
                    />
                    <Stop offset="100%" stopColor="#7C3AED" stopOpacity={0} />
                  </LinearGradient>
                </Defs>

                {/* Subtle reference guide lines (peak, mid, baseline) */}
                <Line
                  x1={PAD_X}
                  y1={PAD_Y}
                  x2={CHART_WIDTH - PAD_X}
                  y2={PAD_Y}
                  stroke="#E4E4E7"
                  strokeWidth={1}
                  strokeDasharray="3 3"
                />
                <Line
                  x1={PAD_X}
                  y1={midY}
                  x2={CHART_WIDTH - PAD_X}
                  y2={midY}
                  stroke="#F4F4F5"
                  strokeWidth={1}
                  strokeDasharray="3 3"
                />
                <Line
                  x1={PAD_X}
                  y1={baseY}
                  x2={CHART_WIDTH - PAD_X}
                  y2={baseY}
                  stroke="#E4E4E7"
                  strokeWidth={1}
                />

                {sparkline.hasActivity ? (
                  <Path d={sparkline.areaPath} fill="url(#kpiSparkFill)" />
                ) : null}
                <Path
                  d={sparkline.linePath}
                  fill="none"
                  stroke={strokeColor}
                  strokeWidth={2}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                {sparkline.hasActivity ? (
                  <Circle
                    cx={sparkline.lastX}
                    cy={sparkline.lastY}
                    r={3.2}
                    fill="#7C3AED"
                  />
                ) : null}
              </Svg>
            </View>

            {/* Right Y-axis scale */}
            <View
              className="justify-between pl-2 items-end"
              style={{ height: CHART_HEIGHT }}
            >
              <Text className="text-[10px] font-mono tabular-nums text-muted-foreground/70">
                {sparkline.hasActivity ? `${formatPeso(sparkline.maxVal)}/h` : "—"}
              </Text>
              <Text className="text-[10px] font-mono tabular-nums text-muted-foreground/50">
                ₱0
              </Text>
            </View>
          </View>

          {/* Bottom X-axis time labels */}
          <View className="mt-1 flex-row items-center justify-between pr-12">
            <Text className="text-[10px] font-mono text-muted-foreground/60">
              {timeAxis.start}
            </Text>
            <Text className="text-[10px] font-mono text-muted-foreground/60">
              {timeAxis.mid}
            </Text>
            <Text className="text-[10px] font-mono text-muted-foreground/60">
              {timeAxis.end}
            </Text>
          </View>
        </View>
      </AnimatedPressable>

      {kpis.pendingOfflineGrants > 0 ? (
        <AnimatedPressable
          onPress={onPressSales}
          className="mt-2.5 flex-row items-center justify-between border-t border-border-subtle pt-2.5"
        >
          <Text className="text-[11px] font-medium text-warning">
            {kpis.pendingOfflineGrants} offline grant
            {kpis.pendingOfflineGrants === 1 ? "" : "s"} pending sync
          </Text>
          <Text className="text-[11px] font-semibold text-primary">
            Review
          </Text>
        </AnimatedPressable>
      ) : null}
    </View>
  );
}
