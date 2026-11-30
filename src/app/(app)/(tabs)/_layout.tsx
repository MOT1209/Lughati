import { Tabs } from 'expo-router/js-tabs';
import { useWindowDimensions } from 'react-native';
import { useTranslation } from 'react-i18next';

import { Icon, type IconName } from '@/components/ui';
import { useTheme } from '@/hooks/useTheme';
import { layout } from '@/theme/tokens';
import { fontFamilies } from '@/theme/typography';

const tabs: { name: string; titleKey: 'tabs.home' | 'tabs.learn' | 'tabs.review' | 'tabs.progress' | 'tabs.profile'; icon: IconName }[] = [
  { name: 'home', titleKey: 'tabs.home', icon: 'home-outline' },
  { name: 'learn', titleKey: 'tabs.learn', icon: 'book-outline' },
  // Every file in this directory becomes a tab screen, so review is declared here on
  // purpose: otherwise it renders with the raw route name and no icon.
  { name: 'review', titleKey: 'tabs.review', icon: 'repeat-outline' },
  { name: 'progress', titleKey: 'tabs.progress', icon: 'stats-chart-outline' },
  { name: 'profile', titleKey: 'tabs.profile', icon: 'person-outline' },
];

export default function TabsLayout() {
  const { t } = useTranslation();
  const { colors } = useTheme();
  // Wide windows (browser tablet/desktop): a side tab bar instead of one stretched across the bottom.
  const wide = useWindowDimensions().width >= layout.wideBreakpoint;

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarPosition: wide ? 'left' : 'bottom',
        tabBarVariant: wide ? 'material' : 'uikit',
        tabBarActiveTintColor: colors.primary,
        tabBarInactiveTintColor: colors.textSecondary,
        tabBarStyle: { backgroundColor: colors.surface, borderTopColor: colors.border, borderColor: colors.border },
        tabBarLabelStyle: { fontFamily: fontFamilies.semibold, fontSize: 12 },
      }}
    >
      {tabs.map((tab) => (
        <Tabs.Screen
          key={tab.name}
          name={tab.name}
          options={{
            title: t(tab.titleKey),
            tabBarAccessibilityLabel: t(tab.titleKey),
            tabBarIcon: ({ focused }) => <Icon name={tab.icon} size={24} color={focused ? 'primary' : 'textSecondary'} />,
          }}
        />
      ))}
    </Tabs>
  );
}
