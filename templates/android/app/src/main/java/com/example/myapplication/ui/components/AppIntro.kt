package com.example.myapplication.ui.components

import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.example.myapplication.R
import com.example.myapplication.ui.theme.LuckyGlass
import kotlinx.coroutines.delay

/**
 * ARION + AppFactory launch intro. Fixed dark aurora background, app icon,
 * name/tagline, "Powered by ARION" glass badge, 2s progress bar and 400ms fade.
 */
@Composable
fun AppIntro(
    appName: String,
    tagline: String,
    onFinished: () -> Unit,
) {
    var fading by remember { mutableStateOf(false) }
    var progressTarget by remember { mutableStateOf(0f) }
    val progress by animateFloatAsState(
        targetValue = progressTarget,
        animationSpec = tween(durationMillis = 2000, easing = LinearEasing),
        label = "intro-progress",
    )
    val alpha by animateFloatAsState(
        targetValue = if (fading) 0f else 1f,
        animationSpec = tween(durationMillis = 400, easing = FastOutSlowInEasing),
        label = "intro-alpha",
    )
    val scale by animateFloatAsState(
        targetValue = if (fading) 1.035f else 1f,
        animationSpec = tween(durationMillis = 400, easing = FastOutSlowInEasing),
        label = "intro-scale",
    )

    LaunchedEffect(Unit) {
        progressTarget = 1f
        delay(2000)
        fading = true
        delay(400)
        onFinished()
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(LuckyGlass.BgDark)
            .drawBehind {
                drawCircle(
                    brush = Brush.radialGradient(
                        colors = listOf(LuckyGlass.AccentBrand.copy(alpha = 0.28f), Color.Transparent),
                        center = Offset(size.width * 0.12f, size.height * 0.08f),
                        radius = size.width * 0.95f,
                    ),
                    radius = size.width * 0.95f,
                    center = Offset(size.width * 0.12f, size.height * 0.08f),
                )
                drawCircle(
                    brush = Brush.radialGradient(
                        colors = listOf(LuckyGlass.Accent2Dark.copy(alpha = 0.20f), Color.Transparent),
                        center = Offset(size.width * 1.0f, size.height * 0.50f),
                        radius = size.width * 0.82f,
                    ),
                    radius = size.width * 0.82f,
                    center = Offset(size.width * 1.0f, size.height * 0.50f),
                )
                drawCircle(
                    brush = Brush.radialGradient(
                        colors = listOf(LuckyGlass.AccentDark.copy(alpha = 0.20f), Color.Transparent),
                        center = Offset(size.width * 0.50f, size.height * 1.05f),
                        radius = size.width * 0.95f,
                    ),
                    radius = size.width * 0.95f,
                    center = Offset(size.width * 0.50f, size.height * 1.05f),
                )
            },
    ) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .graphicsLayer {
                    this.alpha = alpha
                    scaleX = scale
                    scaleY = scale
                }
                .padding(horizontal = 32.dp, vertical = 42.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.Center,
        ) {
            // App icon in a dark glass frame.
            Box(
                modifier = Modifier
                    .size(112.dp)
                    .clip(RoundedCornerShape(32.dp))
                    .background(
                        Brush.linearGradient(
                            listOf(Color(0xDD222740), Color(0xCC111424)),
                        ),
                    )
                    .border(1.dp, Color(0x2BFFFFFF), RoundedCornerShape(32.dp))
                    .padding(10.dp),
                contentAlignment = Alignment.Center,
            ) {
                Image(
                    painter = painterResource(R.drawable.app_logo),
                    contentDescription = appName,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier
                        .fillMaxSize()
                        .clip(RoundedCornerShape(24.dp)),
                )
            }
            Spacer(Modifier.height(22.dp))
            Text(
                text = appName,
                style = MaterialTheme.typography.headlineMedium.copy(
                    fontSize = 28.sp,
                    fontWeight = FontWeight.ExtraBold,
                    letterSpacing = (-0.6).sp,
                ),
                color = LuckyGlass.InkDark,
                textAlign = TextAlign.Center,
            )
            Spacer(Modifier.height(6.dp))
            Text(
                text = tagline,
                style = MaterialTheme.typography.bodySmall,
                color = LuckyGlass.MutedDark,
                textAlign = TextAlign.Center,
            )
            Spacer(Modifier.height(26.dp))

            // Simple single-line attribution: ARION icon + "Powered by ARION" (never wraps).
            Row(
                modifier = Modifier
                    .clip(RoundedCornerShape(999.dp))
                    .background(
                        Brush.linearGradient(listOf(Color(0xDD222740), Color(0xCC111424))),
                    )
                    .border(1.dp, Color(0x2BFFFFFF), RoundedCornerShape(999.dp))
                    .padding(horizontal = 14.dp, vertical = 9.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Image(
                    painter = painterResource(R.drawable.arion_logo),
                    contentDescription = "ARION",
                    modifier = Modifier
                        .size(22.dp)
                        .clip(RoundedCornerShape(6.dp)),
                )
                Text(
                    text = "Powered by ARION",
                    style = MaterialTheme.typography.labelMedium,
                    color = LuckyGlass.InkDark,
                    fontWeight = FontWeight.Bold,
                    maxLines = 1,
                    softWrap = false,
                )
            }

            Spacer(Modifier.height(28.dp))

            // 2s violet → orchid → cyan progress bar.
            val trackShape = RoundedCornerShape(999.dp)
            Box(
                modifier = Modifier
                    .width(196.dp)
                    .height(6.dp)
                    .clip(trackShape)
                    .background(Color(0x1FFFFFFF)),
            ) {
                Box(
                    modifier = Modifier
                        .fillMaxWidth(progress.coerceIn(0f, 1f))
                        .height(6.dp)
                        .clip(trackShape)
                        .background(
                            Brush.horizontalGradient(
                                listOf(LuckyGlass.CtaStart, LuckyGlass.ProgressMid, LuckyGlass.ProgressEnd),
                            ),
                        ),
                )
            }
            Spacer(Modifier.height(12.dp))
            Text(
                text = stringResource(R.string.theme_name),
                style = MaterialTheme.typography.labelSmall,
                color = LuckyGlass.FaintDark,
                textAlign = TextAlign.Center,
            )
        }
    }
}
