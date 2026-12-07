import { permanentRedirect } from "next/navigation";

/**
 * PR-16: church plans are withdrawn from sale, so the "Tell your minister"
 * note is gone. Old links land on Akana for organisations, where churches
 * are welcome as organisations.
 */
export default function TellYourMinisterPage(): never {
  permanentRedirect("/organisations");
}
