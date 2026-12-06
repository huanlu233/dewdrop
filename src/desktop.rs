/// Set native attributes before Winit creates the HWND. DWM handles rounding
/// at the current DPI and suppresses it for maximized or snapped windows.
pub fn configure() -> Result<(), slint::PlatformError> {
    let builder = slint::BackendSelector::new()
        .backend_name("winit".into())
        .renderer_name("femtovg-wgpu".into());
    #[cfg(windows)]
    let builder = {
        use slint::winit_030::winit::{
            platform::windows::{CornerPreference, IconExtWindows, WindowAttributesExtWindows},
            window::Icon,
        };
        builder.with_winit_window_attributes_hook(|attrs| {
            attrs
                .with_taskbar_icon(Icon::from_resource(1, None).ok())
                .with_undecorated_shadow(true)
                .with_corner_preference(CornerPreference::Round)
        })
    };
    builder.select()
}
