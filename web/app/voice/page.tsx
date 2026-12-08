import VoiceIngestionCard from "@/components/VoiceIngestionCard";
import { AppBar, Screen } from "@/components/ui";

export default function VoicePage() {
  return (
    <Screen>
      <AppBar
        back="/"
        title={{ hi: "बोलकर बताएँ", en: "Speak or type" }}
        listen={{
          hi: "बड़ा नीला बटन दबाएँ और दवा का नाम बोलें। या नीचे दवा का नाम लिखें।",
          en: "Press the big blue button and say the medicine name. Or type the name below.",
        }}
      />
      <VoiceIngestionCard />
    </Screen>
  );
}
