export const complaintChannels = ["EMAIL", "PHONE", "PORTAL", "MEETING", "OTHER"] as const;
export const channelLabels = { EMAIL: "E-posta", PHONE: "Telefon", PORTAL: "Müşteri portalı", MEETING: "Görüşme", OTHER: "Diğer" };
export const referenceKinds = ["PROJECT", "PRODUCT"] as const;
export const referenceLabels = { PROJECT: "Proje", PRODUCT: "Ürün" };
export const outcomeLabels = { OPEN: "Açık", RESOLVED: "Doğrudan çözüldü", ESCALATED: "DÖF’e aktarıldı" };
export const eventLabels = { RESPONSE: "Müşteriye yanıt verildi", RESOLUTION: "Doğrudan çözüldü", NOTE: "Takip kaydı eklendi" };

const localCalendar = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Istanbul" });
export const complaintToday = () => localCalendar.format(new Date());
