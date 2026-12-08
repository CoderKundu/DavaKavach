import RxPhotoCapture from "@/components/RxPhotoCapture";
import { AppBar, Screen } from "@/components/ui";

export default function ScanPage() {
  return (
    <Screen>
      <AppBar
        back="/"
        title={{ hi: "पर्ची की फ़ोटो", en: "Prescription photo" }}
        listen={{
          hi: "पर्ची की साफ़ फ़ोटो लें। फिर काली पट्टी से मरीज़ का नाम ढकें और दवा खोजें दबाएँ।",
          en: "Take a clear photo of the prescription. Then cover the patient's name with the black strip and tap Find my medicines.",
        }}
      />
      <RxPhotoCapture />
    </Screen>
  );
}
