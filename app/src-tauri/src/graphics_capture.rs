use std::{
    sync::{Arc, Condvar, Mutex},
    time::Duration,
};
use windows::{
    core::Interface,
    Foundation::TypedEventHandler,
    Graphics::{
        Capture::{
            Direct3D11CaptureFrame, Direct3D11CaptureFramePool, GraphicsCaptureItem,
            GraphicsCaptureSession,
        },
        DirectX::{Direct3D11::IDirect3DDevice, DirectXPixelFormat},
        SizeInt32,
    },
    Win32::{
        Foundation::{E_INVALIDARG, HMODULE, HWND},
        Graphics::{Direct3D::D3D_DRIVER_TYPE_HARDWARE, Direct3D11::*, Dxgi::IDXGIDevice},
        System::WinRT::{
            Direct3D11::{CreateDirect3D11DeviceFromDXGIDevice, IDirect3DDxgiInterfaceAccess},
            Graphics::Capture::IGraphicsCaptureItemInterop,
            RoInitialize, RoUninitialize, RO_INIT_MULTITHREADED,
        },
    },
};

use crate::{game_ocr::Frame, ocr::OcrError};

pub struct Apartment;
impl Apartment {
    pub fn enter() -> Result<Self, OcrError> {
        unsafe { RoInitialize(RO_INIT_MULTITHREADED) }.map_err(unavailable)?;
        Ok(Self)
    }
}

impl Drop for Apartment {
    fn drop(&mut self) {
        unsafe { RoUninitialize() };
    }
}

const FORMAT: DirectXPixelFormat = DirectXPixelFormat::B8G8R8A8UIntNormalized;
const BUFFER_COUNT: i32 = 3;
const FRAME_TIMEOUT: Duration = Duration::from_millis(1200);

fn unavailable(error: windows::core::Error) -> OcrError {
    eprintln!("Windows Graphics Capture failed: {error}");
    OcrError::CaptureUnavailable
}

#[derive(Default)]
struct LatestFrame {
    pending: Mutex<Option<Direct3D11CaptureFrame>>,
    ready: Condvar,
}

pub struct GraphicsCapture {
    latest: Arc<LatestFrame>,
    arrived: i64,
    pool: Direct3D11CaptureFramePool,
    session: GraphicsCaptureSession,
    runtime: IDirect3DDevice,
    device: ID3D11Device,
    context: ID3D11DeviceContext,
    size: SizeInt32,
    received: bool,
}

impl GraphicsCapture {
    pub fn open(hwnd: HWND) -> Result<Option<Self>, OcrError> {
        if !GraphicsCaptureSession::IsSupported().map_err(unavailable)? {
            return Ok(None);
        }
        let factory = windows::core::factory::<GraphicsCaptureItem, IGraphicsCaptureItemInterop>()
            .map_err(unavailable)?;
        let item = match unsafe { factory.CreateForWindow::<GraphicsCaptureItem>(hwnd) } {
            Ok(item) => item,
            Err(error) if error.code() == E_INVALIDARG => return Ok(None),
            Err(error) => return Err(unavailable(error)),
        };

        let size = item.Size().map_err(unavailable)?;
        frame_size(size.Width, size.Height)?;
        let mut device = None;
        let mut context = None;
        unsafe {
            D3D11CreateDevice(
                None,
                D3D_DRIVER_TYPE_HARDWARE,
                HMODULE::default(),
                D3D11_CREATE_DEVICE_BGRA_SUPPORT,
                None,
                D3D11_SDK_VERSION,
                Some(&mut device),
                None,
                Some(&mut context),
            )
        }
        .map_err(unavailable)?;
        let device = device.ok_or(OcrError::CaptureUnavailable)?;
        let context = context.ok_or(OcrError::CaptureUnavailable)?;
        let dxgi: IDXGIDevice = device.cast().map_err(unavailable)?;
        let device_rt: IDirect3DDevice = unsafe { CreateDirect3D11DeviceFromDXGIDevice(&dxgi) }
            .and_then(|device| device.cast())
            .map_err(unavailable)?;
        let pool =
            Direct3D11CaptureFramePool::CreateFreeThreaded(&device_rt, FORMAT, BUFFER_COUNT, size)
                .map_err(unavailable)?;
        let session = pool.CreateCaptureSession(&item).map_err(unavailable)?;
        // Older Windows builds do not expose the cursor setting.
        let _ = session.SetIsCursorCaptureEnabled(false);
        let latest = Arc::new(LatestFrame::default());
        let slot = latest.clone();
        let arrived = pool
            .FrameArrived(&TypedEventHandler::<
                Direct3D11CaptureFramePool,
                windows::core::IInspectable,
            >::new(move |sender, _| {
                if let Some(frame) = sender.as_ref().and_then(|pool| pool.TryGetNextFrame().ok()) {
                    let mut pending = slot
                        .pending
                        .lock()
                        .unwrap_or_else(|error| error.into_inner());
                    if let Some(old) = pending.replace(frame) {
                        let _ = old.Close();
                    }
                    slot.ready.notify_one();
                }
                Ok(())
            }))
            .map_err(unavailable)?;
        let source = Self {
            latest,
            arrived,
            pool,
            session,
            runtime: device_rt,
            device,
            context,
            size,
            received: false,
        };
        source.session.StartCapture().map_err(unavailable)?;
        Ok(Some(source))
    }

    pub fn read(&mut self) -> Result<Frame, OcrError> {
        let pending = self.latest.pending.lock().map_err(|_| OcrError::Failed)?;
        let (mut pending, _) = self
            .latest
            .ready
            .wait_timeout_while(pending, FRAME_TIMEOUT, |frame| frame.is_none())
            .map_err(|_| OcrError::Failed)?;
        let captured = pending.take();
        drop(pending);
        let Some(captured) = captured else {
            return Err(if self.received {
                OcrError::Busy
            } else {
                OcrError::CaptureUnavailable
            });
        };
        let result = self.copy_frame(&captured);
        let _ = captured.Close();
        let (size, frame) = result?;
        if let Some(frame) = frame {
            self.received = true;
            return Ok(frame);
        }
        if let Some(frame) = self
            .latest
            .pending
            .lock()
            .map_err(|_| OcrError::Failed)?
            .take()
        {
            let _ = frame.Close();
        }
        self.pool
            .Recreate(&self.runtime, FORMAT, BUFFER_COUNT, size)
            .map_err(unavailable)?;
        self.size = size;
        Err(OcrError::Busy)
    }

    fn copy_frame(
        &self,
        captured: &Direct3D11CaptureFrame,
    ) -> Result<(SizeInt32, Option<Frame>), OcrError> {
        let size = captured.ContentSize().map_err(unavailable)?;
        let (width, height) = frame_size(size.Width, size.Height)?;
        if size != self.size {
            return Ok((size, None));
        }
        let access: IDirect3DDxgiInterfaceAccess = captured
            .Surface()
            .and_then(|surface| surface.cast())
            .map_err(unavailable)?;
        let texture: ID3D11Texture2D = unsafe { access.GetInterface() }.map_err(unavailable)?;
        let mut desc = D3D11_TEXTURE2D_DESC::default();
        unsafe { texture.GetDesc(&mut desc) };
        if width > desc.Width || height > desc.Height {
            return Err(OcrError::Busy);
        }
        desc.Usage = D3D11_USAGE_STAGING;
        desc.BindFlags = 0;
        desc.CPUAccessFlags = D3D11_CPU_ACCESS_READ.0 as u32;
        desc.MiscFlags = 0;
        let mut staging = None;
        unsafe { self.device.CreateTexture2D(&desc, None, Some(&mut staging)) }
            .map_err(unavailable)?;
        let staging = staging.ok_or(OcrError::CaptureUnavailable)?;
        let mut bgra = Vec::with_capacity((width * height * 4) as usize);
        let mut mapped = D3D11_MAPPED_SUBRESOURCE::default();
        unsafe {
            self.context.CopyResource(&staging, &texture);
            self.context
                .Map(&staging, 0, D3D11_MAP_READ, 0, Some(&mut mapped))
                .map_err(unavailable)?;
            for y in 0..height as usize {
                let row = mapped.pData.cast::<u8>().add(y * mapped.RowPitch as usize);
                bgra.extend_from_slice(std::slice::from_raw_parts(row, width as usize * 4));
            }
            self.context.Unmap(&staging, 0);
        }
        Ok((
            size,
            Some(Frame {
                width,
                height,
                bgra,
            }),
        ))
    }
}

impl Drop for GraphicsCapture {
    fn drop(&mut self) {
        let _ = self.pool.RemoveFrameArrived(self.arrived);
        let _ = self.session.Close();
        if let Some(frame) = self
            .latest
            .pending
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .take()
        {
            let _ = frame.Close();
        }
        let _ = self.pool.Close();
    }
}

fn frame_size(width: i32, height: i32) -> Result<(u32, u32), OcrError> {
    if width <= 0 || height <= 0 {
        return Err(OcrError::CaptureUnavailable);
    }
    if width > 4096 || height > 4096 || i64::from(width) * i64::from(height) > 12_000_000 {
        return Err(OcrError::ImageTooLarge);
    }
    Ok((width as u32, height as u32))
}
