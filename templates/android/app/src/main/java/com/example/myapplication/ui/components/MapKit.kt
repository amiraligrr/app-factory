package com.example.myapplication.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import org.osmdroid.config.Configuration
import org.osmdroid.tileprovider.tilesource.TileSourceFactory
import org.osmdroid.util.GeoPoint
import org.osmdroid.views.CustomZoomButtonsController
import org.osmdroid.views.MapView
import org.osmdroid.views.overlay.Marker
import java.io.File

/**
 * A real, interactive OpenStreetMap (osmdroid) map. Never replace this with a
 * hand-drawn canvas placeholder. Tiles are loaded from OSM when online and the
 * osmdroid tile cache keeps visited areas available offline.
 */
data class MapMarker(
    val lat: Double,
    val lon: Double,
    val title: String,
    val snippet: String = "",
    val id: String = "$lat,$lon,$title",
)

@Composable
fun OsmMapView(
    markers: List<MapMarker>,
    modifier: Modifier = Modifier,
    initialLat: Double = 35.6892,
    initialLon: Double = 51.3890,
    initialZoom: Double = 11.0,
    onMarkerClick: ((MapMarker) -> Unit)? = null,
) {
    val context = LocalContext.current
    val currentMarkers by rememberUpdatedState(markers)
    val currentOnMarkerClick by rememberUpdatedState(onMarkerClick)
    var mapView by remember { mutableStateOf<MapView?>(null) }

    DisposableEffect(Unit) {
        runCatching {
            val base = File(context.filesDir, "osmdroid")
            val tiles = File(base, "tiles")
            base.mkdirs()
            tiles.mkdirs()
            val cfg = Configuration.getInstance()
            cfg.userAgentValue = context.packageName
            cfg.osmdroidBasePath = base
            cfg.osmdroidTileCache = tiles
            cfg.tileFileSystemCacheMaxBytes = 120L * 1024L * 1024L
        }
        onDispose {
            runCatching { mapView?.onPause() }
            runCatching { mapView?.onDetach() }
            mapView = null
        }
    }

    Box(
        modifier = modifier
            .clip(RoundedCornerShape(22.dp))
            .border(1.dp, MaterialTheme.colorScheme.primary.copy(alpha = 0.25f), RoundedCornerShape(22.dp)),
    ) {
        AndroidView(
            modifier = Modifier.fillMaxSize(),
            factory = { ctx ->
                MapView(ctx).apply {
                    setTileSource(TileSourceFactory.MAPNIK)
                    setMultiTouchControls(true)
                    setTilesScaledToDpi(true)
                    setUseDataConnection(true)
                    zoomController.setVisibility(CustomZoomButtonsController.Visibility.NEVER)
                    controller.setZoom(initialZoom)
                    controller.setCenter(GeoPoint(initialLat, initialLon))
                    onResume()
                    mapView = this
                }
            },
            update = { map ->
                val wanted = currentMarkers
                map.overlays.removeAll { it is Marker }
                wanted.forEach { item ->
                    val marker = Marker(map).apply {
                        position = GeoPoint(item.lat, item.lon)
                        setAnchor(Marker.ANCHOR_CENTER, Marker.ANCHOR_BOTTOM)
                        title = item.title
                        snippet = item.snippet
                        setOnMarkerClickListener { _, _ ->
                            currentOnMarkerClick?.invoke(item)
                            true
                        }
                    }
                    map.overlays.add(marker)
                }
                if (wanted.isNotEmpty()) {
                    map.invalidate()
                }
            },
        )
        Text(
            text = "© OpenStreetMap",
            style = MaterialTheme.typography.labelSmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier
                .align(Alignment.BottomStart)
                .padding(8.dp)
                .clip(RoundedCornerShape(8.dp))
                .background(MaterialTheme.colorScheme.surface.copy(alpha = 0.78f))
                .padding(horizontal = 6.dp, vertical = 2.dp),
        )
    }
}
