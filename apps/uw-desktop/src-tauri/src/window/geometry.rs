#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Geometry {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub maximized: bool,
    pub fullscreen: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Step {
    Fullscreen(bool),
    Maximized(bool),
    Place {
        x: i32,
        y: i32,
        width: u32,
        height: u32,
    },
}

pub fn follow(from: &Geometry, to: &Geometry) -> Vec<Step> {
    let mut steps = Vec::new();
    if to.fullscreen && !from.fullscreen {
        steps.push(Step::Fullscreen(false));
    }
    if to.maximized && !from.maximized {
        steps.push(Step::Maximized(false));
    }
    if from.fullscreen {
        if !to.fullscreen {
            steps.push(Step::Fullscreen(true));
        }
    } else if from.maximized {
        if !to.maximized {
            steps.push(Step::Maximized(true));
        }
    } else {
        steps.push(Step::Place {
            x: from.x,
            y: from.y,
            width: from.width,
            height: from.height,
        });
    }
    steps
}

#[cfg(test)]
#[path = "../window_tests.rs"]
mod tests;
