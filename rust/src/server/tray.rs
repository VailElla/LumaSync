// SPDX-License-Identifier: Apache-2.0
//! Only the interactive Windows launcher owns a notification icon.
use std::{
    process::{Child, Command},
    ptr::{null, null_mut},
    sync::atomic::{AtomicPtr, AtomicU32, AtomicUsize, Ordering::Relaxed},
};
use windows_sys::{
    core::w,
    Win32::{
        Foundation::{HWND, LPARAM, LRESULT, WPARAM},
        System::{Console::*, LibraryLoader::GetModuleHandleW, Registry::*},
        UI::{Shell::*, WindowsAndMessaging::*},
    },
};

const CLICK: u32 = WM_APP + 1;
const REFRESH: u32 = WM_APP + 2;
static WINDOW: AtomicPtr<std::ffi::c_void> = AtomicPtr::new(null_mut());
static MODE: AtomicUsize = AtomicUsize::new(0);
static TASKBAR_CREATED: AtomicU32 = AtomicU32::new(0);

pub(super) fn open() -> std::io::Result<Child> {
    Command::new("rundll32.exe")
        .args(["url.dll,FileProtocolHandler", super::ORIGIN])
        .spawn()
}

pub(super) fn update(mode: usize) {
    MODE.store(mode, Relaxed);
    let hwnd = WINDOW.load(Relaxed);
    if !hwnd.is_null() {
        unsafe { PostMessageW(hwnd, REFRESH, 0, 0) };
    }
}

unsafe fn refresh(hwnd: HWND) {
    let mut id = MODE.load(Relaxed);
    if id == 0 {
        let mut light = 1u32;
        let mut size = size_of::<u32>() as u32;
        RegGetValueW(
            HKEY_CURRENT_USER,
            w!("Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize"),
            w!("AppsUseLightTheme"),
            RRF_RT_REG_DWORD,
            null_mut(),
            (&raw mut light).cast(),
            &mut size,
        );
        id = if light == 0 { 2 } else { 1 };
    }
    let load = |metric| {
        let side = GetSystemMetrics(metric);
        LoadImageW(
            GetModuleHandleW(null()),
            id as _,
            IMAGE_ICON,
            side,
            side,
            LR_SHARED,
        )
    };
    let small = load(SM_CXSMICON);
    if small.is_null() {
        return; // Unpackaged development binary without compiled resources.
    }
    let mut data = NOTIFYICONDATAW {
        cbSize: size_of::<NOTIFYICONDATAW>() as u32,
        hWnd: hwnd,
        uID: 1,
        uFlags: NIF_ICON | NIF_MESSAGE | NIF_TIP,
        uCallbackMessage: CLICK,
        hIcon: small,
        ..Default::default()
    };
    for (slot, ch) in data.szTip.iter_mut().zip("LumaSync".encode_utf16()) {
        *slot = ch;
    }
    if Shell_NotifyIconW(NIM_MODIFY, &data) == 0 {
        Shell_NotifyIconW(NIM_ADD, &data);
    }
    // Don't override a shared command prompt or a parent terminal's icon.
    let console = GetConsoleWindow();
    let mut processes = [0; 2];
    if !console.is_null() && GetConsoleProcessList(processes.as_mut_ptr(), 2) == 1 {
        SendMessageW(console, WM_SETICON, ICON_SMALL as _, small as _);
        SendMessageW(console, WM_SETICON, ICON_BIG as _, load(SM_CXICON) as _);
    }
}

unsafe extern "system" fn handler(hwnd: HWND, msg: u32, w: WPARAM, l: LPARAM) -> LRESULT {
    match msg {
        CLICK if l as u32 == WM_LBUTTONUP => {
            let _ = open();
        }
        REFRESH | WM_SETTINGCHANGE | WM_THEMECHANGED => refresh(hwnd),
        WM_DESTROY => {
            WINDOW.store(null_mut(), Relaxed);
            Shell_NotifyIconW(
                NIM_DELETE,
                &NOTIFYICONDATAW {
                    cbSize: size_of::<NOTIFYICONDATAW>() as u32,
                    hWnd: hwnd,
                    uID: 1,
                    ..Default::default()
                },
            );
            PostQuitMessage(0);
        }
        _ if msg != 0 && msg == TASKBAR_CREATED.load(Relaxed) => refresh(hwnd),
        _ => return DefWindowProcW(hwnd, msg, w, l),
    }
    0
}

pub(super) fn start() {
    // Use a hidden top-level window to receive theme and Explorer restarts.
    std::thread::spawn(|| unsafe {
        let class = WNDCLASSW {
            hInstance: GetModuleHandleW(null()),
            lpszClassName: w!("LumaSyncTray"),
            lpfnWndProc: Some(handler),
            ..Default::default()
        };
        if RegisterClassW(&class) == 0 {
            return;
        }
        let hwnd = CreateWindowExW(
            0,
            class.lpszClassName,
            null(),
            0,
            0,
            0,
            0,
            0,
            null_mut(),
            null_mut(),
            class.hInstance,
            null(),
        );
        if hwnd.is_null() {
            return;
        }
        TASKBAR_CREATED.store(RegisterWindowMessageW(w!("TaskbarCreated")), Relaxed);
        WINDOW.store(hwnd, Relaxed);
        refresh(hwnd);
        let mut message = MSG::default();
        while GetMessageW(&mut message, null_mut(), 0, 0) > 0 {
            DispatchMessageW(&message);
        }
    });
}
