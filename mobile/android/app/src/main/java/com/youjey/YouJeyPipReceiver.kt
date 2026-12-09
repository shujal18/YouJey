package com.youjey

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import com.facebook.react.ReactApplication
import com.facebook.react.modules.core.DeviceEventManagerModule

class YouJeyPipReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    val action = when (intent.action) {
      "com.youjey.PIP_PLAY" -> "play"
      "com.youjey.PIP_PAUSE" -> "pause"
      else -> return
    }
    val app = context.applicationContext as? ReactApplication ?: return
    val reactContext = app.reactNativeHost.reactInstanceManager.currentReactContext ?: return
    try {
      reactContext.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
        .emit("YouJeyPipAction", action)
    } catch (e: Exception) {
      android.util.Log.w("YouJeyPip", "Pip action emit failed", e)
    }
  }
}
