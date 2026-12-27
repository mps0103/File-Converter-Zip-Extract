package com.mps.fileconverter

import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.uimanager.ViewManager

class FileBridgePackage : ReactPackage {
    override fun createNativeModules(ctx: ReactApplicationContext): List<NativeModule> {
        // Work folders left behind by a run the system killed part-way.
        DownloadsWriter.purgeStaleWork(ctx)
        return listOf(FileBridgeModule(ctx), ArchiveModule(ctx), BillingModule(ctx), PdfToolsModule(ctx), PdfEditModule(ctx), ImageEditModule(ctx), MediaEditModule(ctx), AudioPreviewModule(ctx))
    }

    override fun createViewManagers(ctx: ReactApplicationContext): List<ViewManager<*, *>> =
        emptyList()
}
