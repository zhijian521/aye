use windows::{
    core::{Result, HSTRING},
    Data::Xml::Dom::XmlDocument,
    UI::Notifications::{ToastNotification, ToastNotificationManager},
};

fn toast(id: &str, message: &str) -> Result<()> {
    let doc = XmlDocument::new()?;
    doc.LoadXml(&HSTRING::from(
        r#"<toast duration="short"><visual><binding template="ToastGeneric"><text>Aye</text><text/></binding></visual></toast>"#,
    ))?;
    let node = doc.GetElementsByTagName(&HSTRING::from("text"))?.Item(1)?;
    node.SetInnerText(&HSTRING::from(message))?;
    let notification = ToastNotification::CreateToastNotification(&doc)?;
    ToastNotificationManager::CreateToastNotifierWithId(&HSTRING::from(id))?.Show(&notification)
}

#[tauri::command]
pub fn show_reminder_notification(window: tauri::WebviewWindow, message: String) -> bool {
    use tauri::Manager;
    if window.label() != "main" || message.trim().is_empty() || message.encode_utf16().count() > 320
    {
        return false;
    }
    toast(&window.app_handle().config().identifier, &message).is_ok()
}
