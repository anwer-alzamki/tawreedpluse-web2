"use client";

import { useState } from "react";
import { FileText, HelpCircle, Image as ImageIcon, LayoutTemplate, Megaphone, Smartphone } from "lucide-react";
import { useT } from "@/lib/i18n";
import { usePermission } from "@/hooks/use-permission";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/menus";
import { PageHeader } from "@/components/shared/page-header";
import { BannersTab } from "./banners-tab";
import { HomeSectionsTab } from "./home-sections-tab";
import { FaqsTab } from "./faqs-tab";
import { CampaignsTab } from "./campaigns-tab";
import { AppConfigTab, LegalTab } from "./settings-editors";

export function ContentView() {
  const { t } = useT();
  const can = usePermission();
  const content = can("content:view");
  const settings = can("settings:view");

  const tabs = [
    { value: "banners", label: t("content.banners"), icon: ImageIcon, show: content, render: () => <BannersTab /> },
    { value: "home", label: t("content.homeLayout"), icon: LayoutTemplate, show: content, render: () => <HomeSectionsTab /> },
    { value: "faqs", label: t("content.faqs"), icon: HelpCircle, show: content, render: () => <FaqsTab /> },
    { value: "campaigns", label: t("content.campaigns"), icon: Megaphone, show: content, render: () => <CampaignsTab /> },
    { value: "legal", label: t("content.legal"), icon: FileText, show: settings, render: () => <LegalTab /> },
    { value: "app", label: t("content.appConfig"), icon: Smartphone, show: settings, render: () => <AppConfigTab /> },
  ].filter((tab) => tab.show);

  const [active, setActive] = useState(tabs[0]?.value ?? "banners");

  return (
    <>
      <PageHeader title={t("content.title")} description={t("content.subtitle")} />
      <Tabs value={active} onValueChange={setActive}>
        <TabsList className="w-full justify-start sm:w-auto">
          {tabs.map((tab) => (
            <TabsTrigger key={tab.value} value={tab.value}>
              <tab.icon aria-hidden /> {tab.label}
            </TabsTrigger>
          ))}
        </TabsList>
        {tabs.map((tab) => (
          <TabsContent key={tab.value} value={tab.value}>
            {active === tab.value && tab.render()}
          </TabsContent>
        ))}
      </Tabs>
    </>
  );
}
