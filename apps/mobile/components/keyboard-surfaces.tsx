import React, {
  type ComponentRef,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Keyboard,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  View,
  type KeyboardEvent,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type ScrollViewProps,
  useWindowDimensions,
} from "react-native";
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

export type KeyboardTargetView = ComponentRef<typeof View>;
export type KeyboardScrollViewInstance = ComponentRef<typeof ScrollView>;

export interface KeyboardMetrics {
  readonly isKeyboardVisible: boolean;
  readonly keyboardHeight: number;
  readonly keyboardTopY: number;
  readonly animationDuration: number;
  readonly computeOverlap: (
    containerBottomY: number,
    fallbackBottomInset?: number,
  ) => number;
}

/**
 * Pure React Native keyboard metrics hook compatible with Expo Go,
 * standalone Android APK (including Android 15+ edge-to-edge), and iOS.
 */
export function useKeyboardMetrics(): KeyboardMetrics {
  const [isKeyboardVisible, setIsKeyboardVisible] = useState(false);
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const [keyboardTopY, setKeyboardTopY] = useState(0);
  const [animationDuration, setAnimationDuration] = useState(220);

  useEffect(() => {
    const showEvent =
      Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow";
    const hideEvent =
      Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide";

    const handleShow = (event: KeyboardEvent) => {
      const coords = event.endCoordinates;
      setIsKeyboardVisible(true);
      setKeyboardHeight(coords?.height ?? 0);
      setKeyboardTopY(coords?.screenY ?? 0);
      setAnimationDuration(event.duration || 220);
    };

    const handleHide = (event: KeyboardEvent) => {
      setIsKeyboardVisible(false);
      setKeyboardHeight(0);
      setKeyboardTopY(0);
      setAnimationDuration(event.duration || 200);
    };

    const showSub = Keyboard.addListener(showEvent, handleShow);
    const hideSub = Keyboard.addListener(hideEvent, handleHide);

    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  const computeOverlap = useCallback(
    (containerBottomY: number, fallbackBottomInset = 0): number => {
      if (!isKeyboardVisible || keyboardHeight <= 0) {
        return 0;
      }

      if (keyboardTopY > 0 && containerBottomY > 0) {
        return Math.max(0, Math.round(containerBottomY - keyboardTopY));
      }

      return Math.max(0, Math.round(keyboardHeight - fallbackBottomInset));
    },
    [isKeyboardVisible, keyboardHeight, keyboardTopY],
  );

  return {
    isKeyboardVisible,
    keyboardHeight,
    keyboardTopY,
    animationDuration,
    computeOverlap,
  };
}

interface KeyboardAwareScrollContextValue {
  readonly scrollToTarget: (
    targetNode: KeyboardTargetView | null,
    extraClearance?: number,
  ) => void;
}

const KeyboardAwareScrollContext =
  createContext<KeyboardAwareScrollContextValue | null>(null);

export function useKeyboardAwareScroll(): KeyboardAwareScrollContextValue | null {
  return useContext(KeyboardAwareScrollContext);
}

export interface KeyboardAwareScrollViewProps extends ScrollViewProps {
  /** Extra clearance added below the scrollable content while the keyboard is visible. */
  extraScrollPadding?: number;
  /** Keep scroll locked at rest when content fits inside the viewport. */
  lockScrollWhenKeyboardClosed?: boolean;
  /** Optional ref to access the underlying ScrollView. */
  scrollRef?: React.RefObject<KeyboardScrollViewInstance | null>;
  /** Set to false inside auto-sized/maxHeight containers (e.g. centered modals) so Yoga does not collapse height to 0. */
  fillAvailableSpace?: boolean;
  /**
   * Set to false when rendered inside a container already positioned above the keyboard
   * (e.g. KeyboardAwareModalContainer) so no extra keyboardHeight padding is added inside the card.
   */
  avoidKeyboardPadding?: boolean;
}

export const KeyboardAwareScrollView: React.FC<KeyboardAwareScrollViewProps> = ({
  children,
  contentContainerStyle,
  extraScrollPadding = 32,
  lockScrollWhenKeyboardClosed = false,
  scrollRef,
  fillAvailableSpace = true,
  avoidKeyboardPadding = true,
  onScroll,
  onLayout,
  onContentSizeChange,
  keyboardShouldPersistTaps = "handled",
  keyboardDismissMode = Platform.OS === "ios" ? "interactive" : "on-drag",
  bounces = false,
  overScrollMode = "never",
  ...rest
}) => {
  const insets = useSafeAreaInsets();
  const { isKeyboardVisible, keyboardHeight } = useKeyboardMetrics();

  const containerRef = useRef<KeyboardTargetView | null>(null);
  const internalScrollRef = useRef<KeyboardScrollViewInstance | null>(null);
  const scrollOffsetYRef = useRef(0);
  const closedContainerHeightRef = useRef(0);
  const lastFocusedRef = useRef<{
    node: KeyboardTargetView | null;
    clearance: number;
  }>({
    node: null,
    clearance: 40,
  });

  const [layoutHeight, setLayoutHeight] = useState(0);
  const [contentHeight, setContentHeight] = useState(0);

  const setCombinedScrollRef = useCallback(
    (instance: KeyboardScrollViewInstance | null) => {
      internalScrollRef.current = instance;
      if (scrollRef) {
        (
          scrollRef as React.MutableRefObject<KeyboardScrollViewInstance | null>
        ).current = instance;
      }
    },
    [scrollRef],
  );

  const prevKeyboardVisibleRef = useRef(false);

  useEffect(() => {
    if (!isKeyboardVisible && layoutHeight > 0) {
      closedContainerHeightRef.current = Math.max(
        closedContainerHeightRef.current,
        layoutHeight,
      );
    }
  }, [isKeyboardVisible, layoutHeight]);

  useEffect(() => {
    if (prevKeyboardVisibleRef.current && !isKeyboardVisible) {
      lastFocusedRef.current = { node: null, clearance: 40 };
    }
    prevKeyboardVisibleRef.current = isKeyboardVisible;
  }, [isKeyboardVisible]);

  const osShrunkBy =
    isKeyboardVisible &&
    closedContainerHeightRef.current > 0 &&
    layoutHeight > 0
      ? Math.max(0, closedContainerHeightRef.current - layoutHeight)
      : 0;

  const remainingKeyboardCover =
    avoidKeyboardPadding && isKeyboardVisible && keyboardHeight > 0
      ? Math.max(0, Math.round(keyboardHeight - insets.bottom - osShrunkBy))
      : 0;

  const dynamicPaddingBottom =
    avoidKeyboardPadding && isKeyboardVisible
      ? remainingKeyboardCover + extraScrollPadding
      : 0;

  const scrollToNodeNow = useCallback(
    (targetNode: KeyboardTargetView | null, extraClearance = 40) => {
      if (!targetNode || !containerRef.current || !isKeyboardVisible) return;

      containerRef.current.measureInWindow(
        (_cx, containerY, _cw, containerH) => {
          if (containerH <= 0) return;

          const visibleHeight = Math.max(
            80,
            containerH - remainingKeyboardCover,
          );

          targetNode.measureInWindow((_tx, targetY, _tw, targetH) => {
            if (targetH <= 0) return;

            const targetTopInContainer = targetY - containerY;
            const targetBottomInContainer = targetTopInContainer + targetH;
            const clearance = avoidKeyboardPadding ? extraClearance : 16;

            if (targetBottomInContainer + clearance > visibleHeight) {
              const delta =
                targetBottomInContainer + clearance - visibleHeight;
              internalScrollRef.current?.scrollTo({
                y: Math.max(0, scrollOffsetYRef.current + delta),
                animated: true,
              });
            } else if (targetTopInContainer < 12) {
              const delta = 12 - targetTopInContainer;
              internalScrollRef.current?.scrollTo({
                y: Math.max(0, scrollOffsetYRef.current - delta),
                animated: true,
              });
            }
          });
        },
      );
    },
    [isKeyboardVisible, remainingKeyboardCover, avoidKeyboardPadding],
  );

  useEffect(() => {
    if (!isKeyboardVisible || !lastFocusedRef.current.node) return;
    const { node, clearance } = lastFocusedRef.current;
    const timer = setTimeout(() => {
      scrollToNodeNow(node, clearance);
    }, 80);
    return () => clearTimeout(timer);
  }, [isKeyboardVisible, layoutHeight, remainingKeyboardCover, scrollToNodeNow]);

  const scrollToTarget = useCallback(
    (targetNode: KeyboardTargetView | null, extraClearance = 40) => {
      lastFocusedRef.current = { node: targetNode, clearance: extraClearance };
      if (isKeyboardVisible) {
        requestAnimationFrame(() => {
          scrollToNodeNow(targetNode, extraClearance);
        });
      }
    },
    [isKeyboardVisible, scrollToNodeNow],
  );

  const flattenedContentStyle = StyleSheet.flatten(contentContainerStyle) || {};
  const basePaddingBottom =
    typeof flattenedContentStyle.paddingBottom === "number"
      ? flattenedContentStyle.paddingBottom
      : 0;

  const isOverflowing = layoutHeight > 0 && contentHeight > layoutHeight + 4;
  const scrollEnabled =
    rest.scrollEnabled !== undefined
      ? rest.scrollEnabled
      : !lockScrollWhenKeyboardClosed || isKeyboardVisible || isOverflowing;

  const handleLayout = useCallback(
    (e: LayoutChangeEvent) => {
      const h = e.nativeEvent.layout.height;
      if (h > 0) {
        setLayoutHeight((prev) => (Math.abs(prev - h) > 1 ? h : prev));
        if (!isKeyboardVisible) {
          closedContainerHeightRef.current = h;
        }
      }
      onLayout?.(e);
    },
    [isKeyboardVisible, onLayout],
  );

  const handleContentSizeChange = useCallback(
    (w: number, h: number) => {
      setContentHeight((prev) => (Math.abs(prev - h) > 1 ? h : prev));
      if (isKeyboardVisible && lastFocusedRef.current.node) {
        const { node, clearance } = lastFocusedRef.current;
        requestAnimationFrame(() => {
          scrollToNodeNow(node, clearance);
        });
      }
      onContentSizeChange?.(w, h);
    },
    [isKeyboardVisible, scrollToNodeNow, onContentSizeChange],
  );

  const handleScroll = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      scrollOffsetYRef.current = e.nativeEvent.contentOffset.y;
      onScroll?.(e);
    },
    [onScroll],
  );

  const contextValue = useMemo<KeyboardAwareScrollContextValue>(
    () => ({ scrollToTarget }),
    [scrollToTarget],
  );

  return (
    <KeyboardAwareScrollContext.Provider value={contextValue}>
      <View
        ref={containerRef}
        style={fillAvailableSpace ? styles.container : styles.shrinkContainer}
        onLayout={handleLayout}
      >
        <ScrollView
          ref={setCombinedScrollRef}
          keyboardShouldPersistTaps={keyboardShouldPersistTaps}
          keyboardDismissMode={keyboardDismissMode}
          bounces={bounces}
          overScrollMode={overScrollMode}
          scrollEventThrottle={16}
          onScroll={handleScroll}
          onContentSizeChange={handleContentSizeChange}
          {...rest}
          scrollEnabled={scrollEnabled}
          contentContainerStyle={[
            contentContainerStyle,
            { paddingBottom: basePaddingBottom + dynamicPaddingBottom },
          ]}
        >
          {children}
        </ScrollView>
      </View>
    </KeyboardAwareScrollContext.Provider>
  );
};

export interface KeyboardAwareModalContainerProps {
  visible: boolean;
  onRequestClose: () => void;
  header: React.ReactNode;
  children: React.ReactNode;
  maxWidth?: number;
  maxHeightRatio?: number;
  maxHeightCap?: number;
}

const MODAL_EASING = Easing.out(Easing.cubic);

/**
 * Centered modal wrapper with a stable fixed maxHeight (never resizes on keyboard toggle)
 * and a GPU-composited Reanimated translateY shift so opening/closing the keyboard is smooth
 * with zero jitter on iOS and Android 15+ edge-to-edge.
 */
export const KeyboardAwareModalContainer: React.FC<
  KeyboardAwareModalContainerProps
> = ({
  visible,
  onRequestClose,
  header,
  children,
  maxWidth = 420,
  maxHeightRatio = 0.72,
  maxHeightCap = 580,
}) => {
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const { isKeyboardVisible, keyboardTopY, animationDuration, computeOverlap } =
    useKeyboardMetrics();

  const backdropRef = useRef<KeyboardTargetView | null>(null);
  const [backdropBottomY, setBackdropBottomY] = useState(windowHeight);
  const [cardHeight, setCardHeight] = useState(0);

  const measureBackdrop = useCallback(() => {
    backdropRef.current?.measureInWindow((_x, y, _w, h) => {
      if (h > 0) {
        setBackdropBottomY(y + h);
      }
    });
  }, []);

  useEffect(() => {
    if (visible) {
      const rafId = requestAnimationFrame(measureBackdrop);
      return () => cancelAnimationFrame(rafId);
    }
  }, [visible, isKeyboardVisible, measureBackdrop]);

  const statusBarInset =
    Platform.OS === "android"
      ? Math.max(insets.top, StatusBar.currentHeight ?? 0)
      : insets.top;

  const topMargin = statusBarInset + 16;
  const bottomMargin = Math.max(insets.bottom + 16, 16);

  const stableMaxHeight = Math.min(
    Math.round(windowHeight * maxHeightRatio),
    maxHeightCap,
  );

  const overlap = computeOverlap(backdropBottomY, insets.bottom);
  let targetTranslateY = 0;

  if (isKeyboardVisible && overlap > 0 && cardHeight > 0) {
    const centeredCardTop = (backdropBottomY - cardHeight) / 2;
    const centeredCardBottom = centeredCardTop + cardHeight;
    const desiredBottom =
      (keyboardTopY > 0 ? keyboardTopY : backdropBottomY - overlap) - 12;

    if (centeredCardBottom > desiredBottom) {
      const neededShift = centeredCardBottom - desiredBottom;
      const maxUpwardShift = Math.max(0, centeredCardTop - topMargin);
      targetTranslateY = -Math.min(neededShift, maxUpwardShift);
    }
  }

  const translateY = useSharedValue(0);

  useEffect(() => {
    const duration = Math.min(Math.max(animationDuration || 220, 160), 280);
    translateY.value = withTiming(targetTranslateY, {
      duration,
      easing: MODAL_EASING,
    });
  }, [targetTranslateY, animationDuration, translateY]);

  const animatedCardStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: translateY.value }],
  }));

  const handleCardLayout = useCallback((e: LayoutChangeEvent) => {
    const h = e.nativeEvent.layout.height;
    if (h > 0) {
      setCardHeight(h);
    }
  }, []);

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={onRequestClose}
    >
      <View
        ref={backdropRef}
        onLayout={measureBackdrop}
        className="flex-1 items-center justify-center bg-foreground/45 px-4"
        style={{
          paddingTop: topMargin,
          paddingBottom: bottomMargin,
        }}
      >
        {/* Sibling backdrop pressable dismisses keyboard without hijacking inner ScrollView gestures */}
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={Keyboard.dismiss}
          accessible={false}
        />

        <Animated.View
          onLayout={handleCardLayout}
          className="w-full overflow-hidden rounded-card border border-border bg-surface px-5 pt-5 pb-4"
          style={[
            styles.cardShadow,
            {
              maxWidth,
              maxHeight: stableMaxHeight,
            },
            animatedCardStyle,
          ]}
        >
          {/* Pinned Modal Header */}
          <View style={styles.headerWrap}>{header}</View>

          {/* Scrollable Form Body */}
          <KeyboardAwareScrollView
            fillAvailableSpace={false}
            avoidKeyboardPadding={false}
            lockScrollWhenKeyboardClosed
            showsVerticalScrollIndicator={false}
            contentContainerStyle={styles.bodyContent}
          >
            {children}
          </KeyboardAwareScrollView>
        </Animated.View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  shrinkContainer: {
    flexShrink: 1,
  },
  cardShadow: {
    elevation: 10,
  },
  headerWrap: {
    flexShrink: 0,
  },
  bodyContent: {
    paddingTop: 14,
    paddingBottom: 4,
  },
});
