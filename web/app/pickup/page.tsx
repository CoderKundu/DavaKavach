"use client";

import { Camera } from "lucide-react";
import PrescriptionPickup from "@/components/PrescriptionPickup";
import { AppBar, ButtonLink, Content, Screen } from "@/components/ui";
import { useLang } from "@/lib/useLang";

export default function PickupPage() {
  const [lang] = useLang("hi");
  const hi = lang === "hi";
  const intro = {
    hi: "इस फ़ोन से की गई खोजें यहाँ दिखेंगी। नई खोज के लिए पर्ची की फ़ोटो लें।",
    en: "Searches made on this phone appear here. Take a prescription photo to start a new one.",
  };

  return (
    <Screen>
      <AppBar back="/" title={{ hi: "मेरी खोजें", en: "My searches" }} listen={intro} />
      <Content>
        <p className="px-1 text-ink-600">{hi ? intro.hi : intro.en}</p>
        <PrescriptionPickup lang={lang} />
        <ButtonLink href="/scan" variant="secondary" full icon={Camera}>
          {hi ? "नई पर्ची की फ़ोटो लें" : "Photo of a new prescription"}
        </ButtonLink>
      </Content>
    </Screen>
  );
}
